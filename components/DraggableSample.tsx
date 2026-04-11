"use client"

import type React from "react"

import { motion, AnimatePresence } from "framer-motion"
import { Play, Pause, Heart, MoreHorizontal, GripVertical, Volume2, Download, Layers } from "lucide-react"
import { useState, useEffect, useRef } from "react"
import Image from "next/image"
import { syncEngine, loadAudioBuffer } from "@/lib/syncEngine"
import { extractBPMFromString, formatTimeSeconds } from "@/lib/utils"
import { isFavorite, toggleFavorite } from "@/lib/favorites"
import WaveSurfer from "wavesurfer.js"
import SampleActionsMenu from "./SampleActionsMenu"
import { useSubscription } from "@/hooks/useSubscription"
import { useLimits } from "@/hooks/useLimits"
import PaywallModal from "@/components/PaywallModal"


// Remove static image imports to avoid Sharp dependency issues during build


interface DraggableSampleProps {
  sample: any
  isPlaying: boolean
  onPlayPause: () => void
  index: number
  audioUrl?: string // Add audio URL prop for real audio files
  recordedAudioBuffer?: AudioBuffer | null // Add recorded audio buffer for compatibility
  recordedBPM?: number | null // Add recorded BPM for compatibility
  originalDetectedBPM?: number | null // Original detected BPM for tempo calculations
  isSyncPlaying?: boolean // NEW: Is this sample currently sync playing with recorded audio?
  onSyncPlay?: () => void // NEW: Handler for sync play
  volume?: number // Add volume prop
  showCheckbox?: boolean // NEW: Whether to show selection checkbox
}

export default function DraggableSample({
  sample,
  isPlaying,
  onPlayPause,
  index,
  audioUrl,
  recordedAudioBuffer,
  recordedBPM,
  originalDetectedBPM,
  isSyncPlaying = false,
  onSyncPlay,
  volume = 1,
  showCheckbox = true
}: DraggableSampleProps) {
  const [isDragging, setIsDragging] = useState(false)
  const [isLiked, setIsLiked] = useState(false)
  const [hasStarted, setHasStarted] = useState(false)
  const [showPaywall, setShowPaywall] = useState(false)
  const { isPro } = useSubscription()
  const { canDownload, incrementDownload } = useLimits(isPro)

  // Load favorite status from Supabase on mount
  useEffect(() => {
    let mounted = true
    const checkFavorite = async () => {
      const isFav = await isFavorite(sample.id)
      if (mounted) setIsLiked(isFav)
    }
    
    checkFavorite()

    // Listen for favorites updates from other components
    const handleFavoritesUpdate = () => {
      checkFavorite()
    }
    window.addEventListener('favoritesUpdated', handleFavoritesUpdate)

    return () => {
      mounted = false
      window.removeEventListener('favoritesUpdated', handleFavoritesUpdate)
    }
  }, [sample.id])
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null)
  const [cachedBlob, setCachedBlob] = useState<Blob | null>(null) // NEW: Cache blob for sync drag
  const [audioProgress, setAudioProgress] = useState(0) // Real audio progress from 0-100
  const [audioDuration, setAudioDuration] = useState(0) // Audio duration in seconds
  const [waveSurfer, setWaveSurfer] = useState<WaveSurfer | null>(null)
  const waveformRef = useRef<HTMLDivElement>(null)
  const isInitializingRef = useRef(false)
  const initTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const cachedTempPathRef = useRef<string | null>(null) // native drag: absolute path to /tmp file

  // Pre-fetch audio on hover — save real temp file for native OS drag
  const prefetchAudio = async () => {
    if (cachedTempPathRef.current || cachedBlob) return // already cached

    // Build absolute URL
    let url = sample.url || audioUrl || `/audio/${sample.filename || sample.name}`
    if (url && !url.startsWith('http')) {
      url = `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`
    }
    if (!url) return

    const electronAPI = (window as any).electronAPI
    if (electronAPI?.saveTempFile) {
      // Electron path: download → save to /tmp → store absolute path in ref
      try {
        const rawName = sample.name || sample.filename || 'sample'
        const fileName = `${rawName.replace(/\.(wav|mp3|ogg|m4a)$/i, '')}.wav`
        const tempPath = await electronAPI.saveTempFile(url, fileName)
        cachedTempPathRef.current = tempPath
        console.log('📦 Cached to disk for native drag:', tempPath)
      } catch (e) {
        console.warn('Native prefetch failed, trying blob fallback:', e)
        try {
          const blob = await fetch(url).then(r => r.blob())
          setCachedBlob(blob)
        } catch { /* silent */ }
      }
    } else {
      // Web/browser fallback: cache as blob
      try {
        const blob = await fetch(url).then(r => r.blob())
        setCachedBlob(blob)
        console.log('📦 Sample pre-fetched (web mode):', sample.name)
      } catch (e) {
        console.warn('Failed to pre-fetch sample:', e)
      }
    }
  }

  // Load audio buffer when component mounts
  useEffect(() => {
    if (audioUrl) {
      console.log('Loading audio buffer for:', audioUrl)
      loadAudioBuffer(audioUrl)
        .then(buffer => {
          console.log('Successfully loaded audio buffer:', buffer)
          setAudioBuffer(buffer)
          setAudioDuration(buffer.duration) // Set the actual audio duration
        })
        .catch(error => {
          console.error('Error loading audio buffer for', audioUrl, ':', error)
          // Try alternative path
          const altUrl = audioUrl.replace('/audio/', '/public/audio/')
          console.log('Trying alternative path:', altUrl)
          loadAudioBuffer(altUrl)
            .then(buffer => {
              console.log('Successfully loaded audio buffer with alt path:', buffer)
              setAudioBuffer(buffer)
              setAudioDuration(buffer.duration) // Set the actual audio duration
            })
            .catch(altError => {
              console.error('Error loading audio buffer with alt path:', altError)
            })
        })
    }
  }, [audioUrl])

  // Update WaveSurfer volume when volume prop changes
  useEffect(() => {
    if (waveSurfer) {
      waveSurfer.setVolume(volume)
    }
  }, [volume, waveSurfer])

  // Initialize WaveSurfer
  useEffect(() => {
    // Clear any existing timeout
    if (initTimeoutRef.current) {
      clearTimeout(initTimeoutRef.current)
    }

    if (waveformRef.current && !waveSurfer && !isInitializingRef.current) {
      // Small debounce to prevent rapid re-initialization
      initTimeoutRef.current = setTimeout(() => {
        isInitializingRef.current = true

        try {
          if (!waveformRef.current) return

          const ws = WaveSurfer.create({
            container: waveformRef.current,
            waveColor: 'rgb(156, 163, 175)', // gray-400
            progressColor: 'rgb(34, 197, 94)', // green-500
            cursorColor: 'transparent',
            barWidth: 2,
            barGap: 1,
            barRadius: 2,
            height: 32, // Keep consistent height, CSS will handle responsive sizing
            normalize: true,
            backend: 'MediaElement', // ✅ CRITICAL FIX: Use MediaElement (HTML5 audio) for pitch preservation
            mediaControls: false,
            interact: true,
            hideScrollbar: true,
            fillParent: true,
            minPxPerSec: 1,
          })

          // ✅ FIX: Enable pitch-preserving time stretching AND looping
          // Wait a tiny bit for the media element to be created
          setTimeout(() => {
            const mediaElement = ws.getMediaElement() as any
            if (mediaElement) {
              mediaElement.preservesPitch = true
              mediaElement.mozPreservesPitch = true // Firefox
              mediaElement.webkitPreservesPitch = true // Safari
              mediaElement.loop = true // ✅ Enable looping
              mediaElement.volume = volume // ✅ Set volume
              console.log('✅ Pitch-preserving time stretch and LOOPING enabled!')
            } else {
              console.warn('⚠️ Could not enable pitch preservation/looping - media element not found')
            }
          }, 100)

          // Set dark mode colors if needed
          if (document.documentElement.classList.contains('dark')) {
            ws.setOptions({
              waveColor: 'rgb(107, 114, 128)', // gray-500 for better contrast in dark mode
              progressColor: 'rgb(34, 197, 94)', // green-500 stays same
            })
          }

          // Load audio — prefer file:// for local public assets in Electron (instant)
          if (audioUrl) {
            const electronAPI = (window as any).electronAPI
            if (electronAPI?.getPublicPath && audioUrl.startsWith('/')) {
              // Resolve to a native file:// path to skip the HTTP server
              electronAPI.getPublicPath(audioUrl)
                .then((absPath: string) => {
                  const fileUrl = `file://${absPath}`
                  ws.load(fileUrl).catch((error: any) => {
                    if (error?.name === 'AbortError') return
                    // Fallback to HTTP URL
                    ws.load(audioUrl).catch((e: any) => { if (e?.name !== 'AbortError') console.error('Fallback audio load error:', e) })
                  })
                })
                .catch(() => {
                  ws.load(audioUrl).catch((e: any) => { if (e?.name !== 'AbortError') console.error('Audio load error:', e) })
                })
            } else {
              ws.load(audioUrl).catch((error) => {
                if (error?.name === 'AbortError') return
                console.error('Error loading audio:', error)
              })
            }
          } else if (sample.isRecentSong && recordedAudioBuffer) {
            // For the recent song, use the recorded audio buffer
            try {
              // Convert AudioBuffer to blob for WaveSurfer
              const numberOfChannels = recordedAudioBuffer.numberOfChannels
              const sampleRate = recordedAudioBuffer.sampleRate
              const length = recordedAudioBuffer.length

              // Create WAV file from AudioBuffer
              const buffer = new ArrayBuffer(44 + length * numberOfChannels * 2)
              const view = new DataView(buffer)

              // WAV header
              const writeString = (offset: number, string: string) => {
                for (let i = 0; i < string.length; i++) {
                  view.setUint8(offset + i, string.charCodeAt(i))
                }
              }

              writeString(0, 'RIFF')
              view.setUint32(4, 36 + length * numberOfChannels * 2, true)
              writeString(8, 'WAVE')
              writeString(12, 'fmt ')
              view.setUint32(16, 16, true)
              view.setUint16(20, 1, true)
              view.setUint16(22, numberOfChannels, true)
              view.setUint32(24, sampleRate, true)
              view.setUint32(28, sampleRate * numberOfChannels * 2, true)
              view.setUint16(32, numberOfChannels * 2, true)
              view.setUint16(34, 16, true)
              writeString(36, 'data')
              view.setUint32(40, length * numberOfChannels * 2, true)

              // Convert audio data
              let offset = 44
              for (let i = 0; i < length; i++) {
                for (let channel = 0; channel < numberOfChannels; channel++) {
                  const sample = Math.max(-1, Math.min(1, recordedAudioBuffer.getChannelData(channel)[i]))
                  view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true)
                  offset += 2
                }
              }

              const blob = new Blob([buffer], { type: 'audio/wav' })
              ws.loadBlob(blob).catch((error) => {
                console.error('Error loading recorded audio:', error)
              })
            } catch (error) {
              console.error('Error converting recorded audio buffer:', error)
              // Fallback to mock waveform
              const mockAudioData = new Float32Array(sample.waveform.length)
              sample.waveform.forEach((val: number, i: number) => {
                mockAudioData[i] = (val / 100 - 0.5) * 2
              })
              const blob = new Blob([mockAudioData.buffer], { type: 'audio/wav' })
              ws.loadBlob(blob).catch((error) => {
                console.error('Error loading mock audio:', error)
              })
            }
          } else {
            // Generate mock waveform for samples without real audio
            const mockAudioData = new Float32Array(sample.waveform.length)
            sample.waveform.forEach((val: number, i: number) => {
              mockAudioData[i] = (val / 100 - 0.5) * 2 // Convert to -1 to 1 range
            })

            try {
              const blob = new Blob([mockAudioData.buffer], { type: 'audio/wav' })
              ws.loadBlob(blob).catch((error) => {
                console.error('Error loading mock audio:', error)
              })
            } catch (error) {
              console.error('Error creating mock audio blob:', error)
            }
          }

          ws.on('ready', () => {
            setAudioDuration(ws.getDuration() || 8) // Default to 8 seconds if no duration

            // ✅ ENSURE pitch preservation is enabled for the media element (all browser variants)
            const mediaElement = ws.getMediaElement() as any
            if (mediaElement) {
              mediaElement.preservesPitch = true
              mediaElement.mozPreservesPitch = true // Firefox
              mediaElement.webkitPreservesPitch = true // Safari/older Chrome
              console.log('✅ Pitch preservation confirmed on ready')
            }

            // Special handling for user's recorded audio
            if (sample.isRecentSong && originalDetectedBPM && recordedBPM) {
              // For user's own audio, calculate rate based on BPM change from original detected BPM
              const rate = recordedBPM / originalDetectedBPM
              ws.setPlaybackRate(rate)
              console.log(`✅ Tempo-adjusted user's audio: ${originalDetectedBPM} BPM → ${recordedBPM} BPM (rate: ${rate.toFixed(3)}x) [PITCH PRESERVED]`)
            } else {
              // Apply tempo matching for library samples: adjust playback rate to match detected BPM
              // Only apply if we have both recordedBPM and sampleActualBPM, and they differ
              const actualBPM = (sample as any)?.originalBpm ?? inferredBpmFromName ?? extractBPMFromString(audioUrl || '') ?? null
              if (recordedBPM && actualBPM && actualBPM > 0 && actualBPM !== recordedBPM) {
                const rate = recordedBPM / actualBPM
                ws.setPlaybackRate(rate)
                console.log(`✅ Tempo-matched "${sample?.name}": ${actualBPM} BPM → ${recordedBPM} BPM (rate: ${rate.toFixed(3)}x) [PITCH PRESERVED]`)
              } else if (recordedBPM && actualBPM) {
                console.log(`✓ "${sample?.name}" already matches: ${actualBPM} BPM = ${recordedBPM} BPM`)
                ws.setPlaybackRate(1.0)
              } else {
                ws.setPlaybackRate(1.0) // Reset to normal speed if no tempo match needed
              }
            }
          })

          ws.on('audioprocess', () => {
            if (ws.getDuration() > 0) {
              const progress = (ws.getCurrentTime() / ws.getDuration()) * 100
              setAudioProgress(progress)
            }
          })

          ws.on('finish', () => {
            if (isPlaying) {
              ws.seekTo(0)
              ws.play()
            } else {
              setAudioProgress(0)
              setHasStarted(false)
            }
          })

          ws.on('error', (error: any) => {
            if (error?.name === 'AbortError' || (typeof error === 'string' && error.includes('AbortError'))) return
            console.error('WaveSurfer error:', error)
          })

          setWaveSurfer(ws)
          isInitializingRef.current = false

        } catch (error) {
          console.error('Error initializing WaveSurfer:', error)
          isInitializingRef.current = false
        }
      }, 50) // 50ms debounce
    }

    // Cleanup function for this effect
    return () => {
      // Clear timeout on cleanup
      if (initTimeoutRef.current) {
        clearTimeout(initTimeoutRef.current)
      }
    }
  }, [waveformRef.current, sample.waveform, audioUrl])

  // Update playback rate when recordedBPM changes (for tempo matching)
  useEffect(() => {
    if (waveSurfer && recordedBPM) {
      // ✅ ENSURE pitch preservation is enabled when BPM changes (all browser variants)
      const mediaElement = waveSurfer.getMediaElement() as any
      if (mediaElement) {
        mediaElement.preservesPitch = true
        mediaElement.mozPreservesPitch = true // Firefox
        mediaElement.webkitPreservesPitch = true // Safari/older Chrome
      }

      // Special handling for user's recorded audio
      if (sample.isRecentSong && originalDetectedBPM) {
        // For user's own audio, calculate rate based on BPM change from original detected BPM
        const rate = recordedBPM / originalDetectedBPM
        waveSurfer.setPlaybackRate(rate)
        console.log(`🔄 Updated tempo for user's audio: ${originalDetectedBPM} BPM → ${recordedBPM} BPM (rate: ${rate.toFixed(3)}x) [PITCH PRESERVED]`)
      } else {
        // For library samples, match to the new BPM
        const inferredBpmFromName = extractBPMFromString(sample?.name || sample?.filename || '')
        const actualBPM = (sample as any)?.originalBpm ?? inferredBpmFromName ?? extractBPMFromString(audioUrl || '') ?? null
        if (actualBPM && actualBPM > 0 && actualBPM !== recordedBPM) {
          const rate = recordedBPM / actualBPM
          waveSurfer.setPlaybackRate(rate)
          console.log(`🔄 Updated tempo match for "${sample?.name}": ${actualBPM} BPM → ${recordedBPM} BPM (rate: ${rate.toFixed(3)}x) [PITCH PRESERVED]`)
        } else if (actualBPM && actualBPM === recordedBPM) {
          waveSurfer.setPlaybackRate(1.0)
        }
      }
    }
  }, [recordedBPM, originalDetectedBPM, waveSurfer, sample, audioUrl])

  // Update volume when prop changes
  useEffect(() => {
    if (waveSurfer) {
      waveSurfer.setVolume(volume)
    }
  }, [volume, waveSurfer])

  // Handle WaveSurfer play/pause 
  useEffect(() => {
    if (waveSurfer && !isInitializingRef.current) {
      try {
        if (isPlaying && !hasStarted) {
          console.log('Playing audio with WaveSurfer:', audioUrl)
          setHasStarted(true)
          waveSurfer.play().catch((error) => {
            console.error('Error playing WaveSurfer:', error)
            setHasStarted(false)
          })
        } else if (!isPlaying && hasStarted) {
          console.log('Pausing audio with WaveSurfer:', audioUrl)
          waveSurfer.pause()
          setHasStarted(false)
        }
      } catch (error) {
        console.error('Error controlling WaveSurfer playback:', error)
        setHasStarted(false)
      }
    }
  }, [isPlaying, waveSurfer, hasStarted, audioUrl])

  // ✅ NEW: Handle Sync Play Visualization
  // When sync playing, WaveSurfer is idle (playback managed by SyncEngine), so we manually animate the cursor/progress
  useEffect(() => {
    let animationFrameId: number
    let startTime: number

    if (isSyncPlaying && waveSurfer && audioDuration > 0) {
      console.log('Starting sync visualization...')
      startTime = Date.now()

      const animate = () => {
        const elapsed = (Date.now() - startTime) / 1000 // Seconds
        // Handle looping based on duration (assuming SyncEngine loops)
        const currentLoopTime = elapsed % audioDuration
        const progressPercent = currentLoopTime / audioDuration

        // Update WaveSurfer cursor
        waveSurfer.seekTo(progressPercent)

        // Update state progress
        setAudioProgress(progressPercent * 100)

        animationFrameId = requestAnimationFrame(animate)
      }

      animate()
    } else if (!isSyncPlaying && waveSurfer && !isPlaying) {
      // Reset if stopped and not normally playing
      // waveSurfer.seekTo(0) // Optional: reset to start
    }

    return () => {
      cancelAnimationFrame(animationFrameId)
    }
  }, [isSyncPlaying, waveSurfer, audioDuration, isPlaying])

  // Component unmount cleanup
  useEffect(() => {
    const currentWaveSurfer = waveSurfer

    return () => {
      // Clear any pending initialization
      if (initTimeoutRef.current) {
        clearTimeout(initTimeoutRef.current)
      }

      if (currentWaveSurfer) {
        try {
          // Try to pause first if possible
          try {
            currentWaveSurfer.pause()
          } catch (pauseError) {
            // Ignore pause errors
          }

          // Then destroy
          currentWaveSurfer.destroy()
        } catch (error) {
          // Ignore cleanup errors on unmount
          console.warn('WaveSurfer cleanup warning:', error)
        }
      }
      isInitializingRef.current = false
    }
  }, [waveSurfer])

  // Use real audio progress
  const currentProgress = audioProgress

  // Derive BPM from provided data or filename as fallback
  // For recommendation cards, prioritize recordedBPM (detected BPM) so all cards show the same BPM
  const inferredBpmFromName = extractBPMFromString(sample?.name || sample?.filename)
  // Prioritize recordedBPM when available (this is the detected BPM that should be shown on all recommendation cards)
  const displayBpm = recordedBPM ?? sample?.bpm ?? inferredBpmFromName ?? null

  // Get the actual BPM of this sample file (for tempo matching calculation)
  // This is the sample's natural BPM before tempo adjustment
  // Use originalBpm if available (stored from metadata), otherwise parse from filename/URL
  const sampleActualBPM = (sample as any)?.originalBpm ?? inferredBpmFromName ?? extractBPMFromString(audioUrl || '') ?? null

  // Calculate playback rate to tempo-match this sample to the detected BPM
  // Formula: playbackRate = detectedBPM / sampleActualBPM
  // If detected is 104 and sample is 113, rate = 104/113 = 0.92 (plays slower)
  const playbackRate = recordedBPM && sampleActualBPM && sampleActualBPM > 0
    ? recordedBPM / sampleActualBPM
    : 1.0 // Default to 1.0 if we can't calculate

  // Function to get the appropriate image for each drum type
  const getDrumImage = (category: string) => {
    switch (category?.toLowerCase()) {
      case "full-drums":
      case "full drum loops":
        return "/images/kickdrum.jpg"
      case "kick-loops":
      case "kick loops":
        return "/images/kickdrum.jpg"
      case "top-loops":
      case "top loops":
        return "/images/hihat.png"
      case "shaker-loops":
      case "shaker loops":
        return "/images/shekere.jpg"
      case "fills-rolls":
      case "fills & rolls":
        return "/images/tomimage.jpg"
      case "percussions":
        return "/images/talkingdrum.jpg"
      default:
        return "/images/kickdrum.jpg" // Default fallback
    }
  }

  const handleDragStart = (e: React.DragEvent) => {
    setIsDragging(true)

    // Get the real audio URL from the sample
    let realAudioUrl = sample.url || audioUrl || `/audio/${sample.filename || sample.name}`
    if (realAudioUrl && !realAudioUrl.startsWith('http')) {
      realAudioUrl = `${window.location.origin}${realAudioUrl.startsWith('/') ? '' : '/'}${realAudioUrl}`
    }

    const rawName = sample.name || sample.filename || 'sample'
    const cleanName = rawName.replace(/\.(wav|mp3|ogg|m4a)$/i, '')
    const finalFileName = `${cleanName}.wav`

    console.log('🖱️ Dragging sample:', sample.name, 'URL:', realAudioUrl)

    // ── Electron: native OS drag ───────────────────────────────────────────────
    const electronAPI = (window as any).electronAPI
    if (electronAPI?.startDrag && cachedTempPathRef.current) {
      // Real /tmp file is ready — hand off to Electron's native startDrag
      e.preventDefault()
      electronAPI.startDrag(cachedTempPathRef.current)
      console.log('🎯 Native OS drag started:', cachedTempPathRef.current)
      return
    }
    // If no cached path yet, trigger background prefetch for next time
    if (electronAPI?.saveTempFile && !cachedTempPathRef.current) {
      prefetchAudio() // fire-and-forget
    }

    // ── Web fallback: dataTransfer URL/blob ────────────────────────────────────
    const dragData = { type: 'audio/sample', name: finalFileName, url: realAudioUrl, bpm: sample.bpm }
    e.dataTransfer.setData('text/plain', realAudioUrl)
    e.dataTransfer.setData('text/uri-list', realAudioUrl)
    e.dataTransfer.setData('application/json', JSON.stringify(dragData))

    if (cachedBlob) {
      try {
        const audioFile = new File([cachedBlob], finalFileName, {
          type: cachedBlob.type || 'audio/wav',
          lastModified: Date.now()
        })
        e.dataTransfer.items.add(audioFile)
        console.log('✅ Added cached File blob to drag')
      } catch (error) {
        console.warn('Error adding cached file:', error)
      }
    }

    // Custom drag image
    const dragImage = document.createElement('div')
    dragImage.innerHTML = `<div style="background:linear-gradient(135deg,#10b981,#059669);color:white;padding:12px 16px;border-radius:8px;font-family:system-ui;font-size:14px;font-weight:600;box-shadow:0 10px 25px rgba(0,0,0,.3);white-space:nowrap">🎵 ${sample.name}</div>`
    dragImage.style.cssText = 'position:absolute;top:-1000px'
    document.body.appendChild(dragImage)
    e.dataTransfer.setDragImage(dragImage, 0, 0)
    setTimeout(() => document.body.removeChild(dragImage), 0)
    e.dataTransfer.effectAllowed = 'copy'
  }

  const handleDragEnd = () => {
    setIsDragging(false)
  }

  const handleDownload = async () => {
    // Enforce per-session download limit for free users
    if (!canDownload) { setShowPaywall(true); return }

    // Server-side limit check + analytics tracking
    const allowed = await incrementDownload(sample.id, sample.pack_id)
    if (!allowed) { setShowPaywall(true); return }

    try {
      const realAudioUrl = sample.url || audioUrl || `/audio/${sample.filename || sample.name}`
      const response = await fetch(realAudioUrl)
      if (!response.ok) throw new Error('Failed to fetch audio file')

      const audioBlob = await response.blob()
      const url = window.URL.createObjectURL(audioBlob)
      const link = document.createElement('a')
      link.href = url
      link.download = sample.name || sample.filename || 'sample.wav'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Download failed:', error)
      const realAudioUrl = sample.url || audioUrl || `/audio/${sample.filename || sample.name}`
      window.open(realAudioUrl, '_blank')
    }
  }

  return (
    <>
      {showPaywall && <PaywallModal onDismiss={() => setShowPaywall(false)} />}
      <motion.div
      className={`backdrop-blur-sm rounded-xl border overflow-hidden transition-all duration-300 group cursor-grab active:cursor-grabbing relative ${sample.isRecentSong
        ? "bg-gradient-to-r from-blue-500/20 to-purple-500/20 border-blue-400/50 dark:border-blue-500/50 hover:border-blue-400 dark:hover:border-blue-400"
        : "bg-white/60 dark:bg-gray-800/60 border-gray-200 dark:border-gray-700 hover:border-green-500/50"
        } ${isDragging ? "opacity-50 scale-95" : ""
        }`}
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: index * 0.05 }}
      whileHover={{ scale: 1.01, y: -1 }}
      draggable
      onMouseEnter={prefetchAudio}
      onDragStart={(e) => handleDragStart(e as any)}
      onDragEnd={handleDragEnd}
    >
      {/* Splice-style horizontal layout - Responsive */}
      <div className="flex items-center p-2 sm:p-3 lg:p-4 space-x-2 sm:space-x-3 lg:space-x-4">
        {/* Selection checkbox on the far left - Optional */}
        {showCheckbox && (
          <div className="flex-shrink-0">
            <input
              type="checkbox"
              className="w-4 h-4 text-green-600 bg-gray-100 border-gray-300 rounded focus:ring-green-500 dark:focus:ring-green-600 dark:ring-offset-gray-800 focus:ring-2 dark:bg-gray-700 dark:border-gray-600"
            />
          </div>
        )}

        {/* Artwork (square) - Responsive sizing */}
        <div className={`flex-shrink-0 w-10 h-10 sm:w-12 sm:h-12 relative overflow-hidden border ${sample.isRecentSong
          ? "bg-gradient-to-br from-blue-500/30 to-purple-500/30 border-blue-400/50 dark:border-blue-500/50"
          : "bg-gradient-to-br from-green-500/20 to-green-600/20 border-gray-200 dark:border-gray-700"
          }`}>
          {sample.isRecentSong ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-6 h-6 sm:w-8 sm:h-8 bg-gradient-to-br from-blue-500 to-purple-500 rounded-full flex items-center justify-center">
                <svg className="w-3 h-3 sm:w-4 sm:h-4 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                </svg>
              </div>
            </div>
          ) : (
            <>
              {/* Use sample.imageUrl if available, otherwise fallback to category-based drum image */}
              <Image
                src={sample.imageUrl && sample.imageUrl !== '/placeholder.jpg' ? sample.imageUrl : getDrumImage(sample.category)}
                alt={sample.category || "Drum"}
                fill
                className="object-cover"
                unoptimized={!!(sample.imageUrl && sample.imageUrl.startsWith('http'))} // Bypass optimization for remote URLs to avoid config issues
                onError={(e) => {
                  // Fallback to drum image on error
                  const target = e.target as HTMLImageElement;
                  // Changing src on Next/Image might be tricky directly on error, but we can try manual handling or assume it works if valid.
                  // Actually Next/Image onError is on the wrapper? 
                  // If src fails, it shows broken image.
                  // For now, let's rely on valid URLs.
                }}
              />
              <div className="absolute inset-0 bg-black/10" />
            </>
          )}
        </div>

        {/* Play button and Sync button beside the artwork - Responsive sizing */}
        <div className="flex-shrink-0 flex items-center space-x-1 sm:space-x-2">
          <motion.button
            onClick={onPlayPause}
            className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-all duration-200 ${isPlaying
              ? "bg-green-500 text-white shadow-lg shadow-green-500/30"
              : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-green-50 dark:hover:bg-green-900/20 hover:text-green-600 dark:hover:text-green-400 hover:shadow-md"
              }`}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
          >
            {isPlaying ? <Pause className="w-3 h-3 sm:w-4 sm:h-4" /> : <Play className="w-3 h-3 sm:w-4 sm:h-4 ml-0.5" />}
          </motion.button>

          {/* ✅ NEW: Sync Play button - Only show if not the "YOUR AUDIO" card and has onSyncPlay handler */}
          {!sample.isRecentSong && onSyncPlay && recordedAudioBuffer && (
            <motion.button
              onClick={onSyncPlay}
              className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-all duration-200 ${isSyncPlaying
                ? "bg-blue-500 text-white shadow-lg shadow-blue-500/30"
                : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 hover:text-blue-600 dark:hover:text-blue-400 hover:shadow-md"
                }`}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              title="Sync play with your audio"
            >
              {isSyncPlaying ? <Pause className="w-3 h-3 sm:w-4 sm:h-4" /> : <Layers className="w-3 h-3 sm:w-4 sm:h-4" />}
            </motion.button>
          )}
        </div>

        {/* Filename and Tags - Responsive */}
        <div className="flex-shrink-0 min-w-0 hidden sm:block" style={{ width: '150px' }}>
          <h3 className={`font-semibold truncate text-xs sm:text-sm mb-1 ${sample.isRecentSong
            ? "text-blue-700 dark:text-blue-300"
            : "text-gray-800 dark:text-gray-200"
            }`}>
            {sample.name}
          </h3>
          <div className="flex items-center space-x-1 text-xs text-gray-500 dark:text-gray-400">
            {sample.isRecentSong ? (
              <>
                <span className="px-1 py-0.5 bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 rounded text-xs"></span>
                <span className="px-1 py-0.5 bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 rounded text-xs">captured</span>
              </>
            ) : (
              <>
                <span className="px-1 py-0.5 bg-gray-100 dark:bg-gray-700 rounded text-xs">afrobeat</span>
                <span className="px-1 py-0.5 bg-gray-100 dark:bg-gray-700 rounded text-xs">drums</span>
              </>
            )}
          </div>
        </div>

        {/* Mobile filename - shown only on mobile */}
        <div className="flex-shrink-0 min-w-0 sm:hidden">
          <h3 className={`font-semibold truncate text-xs ${sample.isRecentSong
            ? "text-blue-700 dark:text-blue-300"
            : "text-gray-800 dark:text-gray-200"
            }`}>
            {sample.name}
          </h3>
        </div>

        {/* Waveform visualization stretched horizontally to occupy most of the row width - Responsive */}
        <div className="flex-1 min-w-0 mx-2 sm:mx-3 lg:mx-4">
          <div
            ref={waveformRef}
            className="w-full h-6 sm:h-7 lg:h-8 rounded-lg overflow-hidden cursor-pointer transition-all duration-300 hover:bg-gray-50 dark:hover:bg-gray-700/50"
            style={{
              background: 'transparent',
            }}
          >
            {/* WaveSurfer will render here */}
          </div>
        </div>

        {/* Time duration displayed to the right of the waveform - Hidden on mobile */}
        <div className="flex-shrink-0 text-right hidden sm:block">
          <div className="text-xs sm:text-sm font-mono text-gray-600 dark:text-gray-400">
            {audioDuration > 0 ? formatTimeSeconds(audioDuration) : sample.duration}
          </div>
        </div>

        {/* BPM value placed next to the time - Responsive sizing */}
        <div className="flex-shrink-0">
          <div className="bg-gray-100 dark:bg-gray-700 rounded-lg px-2 sm:px-3 py-1.5 sm:py-2 text-center border border-gray-200 dark:border-gray-600 min-w-[50px] sm:min-w-[60px]">
            <div className="text-xs text-gray-500 dark:text-gray-400 mb-0.5">BPM</div>
            <div className="text-xs sm:text-sm font-mono font-semibold text-green-600 dark:text-green-400">{displayBpm ?? "--"}</div>
          </div>
        </div>

        {/* Action Icons - Heart, Checkmark, Three Dots - Responsive sizing */}
        <div className="flex-shrink-0 flex items-center space-x-1 sm:space-x-2">
          {/* Heart (Favorite) */}
          <motion.button
            onClick={async () => {
              // Optimistic UI update
              setIsLiked(!isLiked)
              try {
                const newLikedState = await toggleFavorite(sample)
                setIsLiked(newLikedState)
              } catch (e) {
                // Revert on error
                setIsLiked(isLiked)
              }
            }}
            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-all duration-200 ${isLiked
              ? "text-red-500 bg-red-50 dark:bg-red-900/20"
              : "text-gray-400 dark:text-gray-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
              }`}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            title={isLiked ? "Remove from favorites" : "Add to favorites"}
          >
            <Heart className={`w-3 h-3 sm:w-4 sm:h-4 ${isLiked ? "fill-current" : ""}`} />
          </motion.button>

          {/* Download Button (formerly checkmark) - Hidden on mobile */}
          <motion.button
            onClick={handleDownload}
            className="hidden sm:flex w-7 h-7 sm:w-8 sm:h-8 rounded-full text-gray-400 dark:text-gray-500 hover:text-green-600 dark:hover:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/20 transition-colors items-center justify-center"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            title="Download audio file"
          >
            <Download className="w-3 h-3 sm:w-4 sm:h-4" />
          </motion.button>

          {/* Three Dots (More Options) */}
          {/* Three Dots (More Options) */}
          {/* Three Dots (More Options) */}
          <div className="relative">
            <SampleActionsMenu
              sample={sample}
              buttonClass="w-7 h-7 sm:w-8 sm:h-8 rounded-full text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center"
            />
          </div>
        </div>
      </div>

      {/* Active playing indicator */}
      {isPlaying && (
        <motion.div
          className="absolute inset-0 border-2 border-green-500 rounded-xl pointer-events-none"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0.3, 1, 0.3] }}
          transition={{ duration: 2, repeat: Number.POSITIVE_INFINITY }}
        />
      )}

      {/* Drag overlay */}
      {isDragging && (
        <div className="absolute inset-0 bg-green-500/20 border-2 border-green-500 border-dashed rounded-xl pointer-events-none" />
      )}
    </motion.div>
    </>
  )
}
