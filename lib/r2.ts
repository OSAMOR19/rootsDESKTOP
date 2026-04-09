import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// ─── Lazy-initialised client ──────────────────────────────────────────────────
// Avoids build-time crashes when env vars are absent (Next.js static analysis).
// The client is only created on first actual API call.
let _r2Client: S3Client | null = null;
let _bucketName: string | null = null;

function getR2Client(): S3Client {
  if (!_r2Client) {
    const required = [
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_ACCOUNT_ID',
      'R2_BUCKET_NAME',
      'R2_ENDPOINT',
    ];
    for (const envVar of required) {
      if (!process.env[envVar]) {
        throw new Error(`Missing required environment variable: ${envVar}`);
      }
    }
    _r2Client = new S3Client({
      region: 'auto',
      endpoint: process.env.R2_ENDPOINT,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID!,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
      },
      forcePathStyle: true,
    });
  }
  return _r2Client;
}

function getBucketName(): string {
  if (!_bucketName) {
    if (!process.env.R2_BUCKET_NAME) {
      throw new Error('Missing required environment variable: R2_BUCKET_NAME');
    }
    _bucketName = process.env.R2_BUCKET_NAME!;
  }
  return _bucketName;
}

// Named export — proxies to the real client on first access
export const r2Client = new Proxy({} as S3Client, {
  get(_target, prop) {
    return (getR2Client() as any)[prop];
  },
});

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UploadFileResult {
  success: boolean;
  fileName: string;
  url: string;
  size: number;
  contentType: string;
}

export interface FileInfo {
  key: string;
  size: number;
  lastModified: Date;
  url: string;
}

export interface ListFilesResult {
  success: boolean;
  files: FileInfo[];
  count: number;
}

export interface DeleteFileResult {
  success: boolean;
  fileName: string;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Upload a file to Cloudflare R2.
 */
export async function uploadFile(
  file: Buffer,
  fileName: string,
  contentType: string
): Promise<UploadFileResult> {
  try {
    const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');

    const command = new PutObjectCommand({
      Bucket: getBucketName(),
      Key: sanitizedFileName,
      Body: file,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000',
    });

    await getR2Client().send(command);

    const publicUrl = getPublicFileUrl(sanitizedFileName);

    return {
      success: true,
      fileName: sanitizedFileName,
      url: publicUrl,
      size: file.length,
      contentType,
    };
  } catch (error) {
    console.error('Error uploading file to R2:', error);
    throw new Error(`Failed to upload file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Get a public URL for a file in R2.
 */
export function getPublicFileUrl(fileName: string): string {
  if (process.env.R2_PUBLIC_DOMAIN) {
    const domain = process.env.R2_PUBLIC_DOMAIN.replace(/\/$/, '');
    return `${domain}/${fileName}`;
  }

  if (process.env.R2_DEV_SUBDOMAIN) {
    const domain = process.env.R2_DEV_SUBDOMAIN.replace(/\/$/, '');
    return `${domain}/${fileName}`;
  }

  const accountId = process.env.R2_ACCOUNT_ID!;
  return `https://${getBucketName()}.${accountId}.r2.cloudflarestorage.com/${fileName}`;
}

/**
 * Get a presigned URL for private file access.
 */
export async function getPresignedUrl(
  fileName: string,
  expiresIn: number = 3600
): Promise<string> {
  try {
    const command = new GetObjectCommand({
      Bucket: getBucketName(),
      Key: fileName,
    });

    const url = await getSignedUrl(getR2Client(), command, { expiresIn });
    return url;
  } catch (error) {
    console.error('Error generating presigned URL:', error);
    throw new Error(`Failed to generate presigned URL: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * List all files in the R2 bucket (auto-paginates through all results).
 */
export async function listFiles(
  prefix?: string,
  maxKeys: number = 10000
): Promise<ListFilesResult> {
  try {
    const allFiles: FileInfo[] = [];
    let continuationToken: string | undefined;
    const pageSize = Math.min(1000, maxKeys);

    while (true) {
      const cmd = new ListObjectsV2Command({
        Bucket: getBucketName(),
        Prefix: prefix,
        MaxKeys: pageSize,
        ContinuationToken: continuationToken,
      });

      // eslint-disable-next-line no-await-in-loop
      const page = await getR2Client().send(cmd) as import('@aws-sdk/client-s3').ListObjectsV2CommandOutput;

      const pageFiles: FileInfo[] = (page.Contents || []).map((item) => ({
        key: item.Key!,
        size: item.Size || 0,
        lastModified: item.LastModified || new Date(),
        url: getPublicFileUrl(item.Key!),
      }));

      allFiles.push(...pageFiles);

      if (!page.IsTruncated || allFiles.length >= maxKeys) {
        break;
      }

      continuationToken = page.NextContinuationToken;
    }

    const files = allFiles.slice(0, maxKeys);

    return {
      success: true,
      files,
      count: files.length,
    };
  } catch (error) {
    console.error('Error listing files from R2:', error);
    throw new Error(`Failed to list files: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Delete a file from R2.
 */
export async function deleteFile(fileName: string): Promise<DeleteFileResult> {
  try {
    const command = new DeleteObjectCommand({
      Bucket: getBucketName(),
      Key: fileName,
    });

    await getR2Client().send(command);

    return {
      success: true,
      fileName,
    };
  } catch (error) {
    console.error('Error deleting file from R2:', error);
    throw new Error(`Failed to delete file: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Check if a file exists in R2.
 */
export async function fileExists(fileName: string): Promise<boolean> {
  try {
    const command = new GetObjectCommand({
      Bucket: getBucketName(),
      Key: fileName,
    });

    await getR2Client().send(command);
    return true;
  } catch (error: any) {
    if (error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) {
      return false;
    }
    throw error;
  }
}
