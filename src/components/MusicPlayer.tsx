import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Music, Pause, Play, Volume2, VolumeX } from 'lucide-react'

const YT_VIDEO_ID = 'mjvGjUovxPU'
const YT_WATCH_URL = `https://youtu.be/${YT_VIDEO_ID}`

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          videoId: string
          playerVars?: Record<string, string | number>
          events?: {
            onReady?: (e: { target: YTPlayer }) => void
            onStateChange?: (e: { data: number }) => void
          }
        },
      ) => YTPlayer
      PlayerState?: {
        PLAYING: number
        PAUSED: number
        ENDED: number
      }
    }
    onYouTubeIframeAPIReady?: () => void
  }
}

interface YTPlayer {
  playVideo: () => void
  pauseVideo: () => void
  mute: () => void
  unMute: () => void
  isMuted: () => boolean
  setVolume: (v: number) => void
  destroy: () => void
}

interface MusicPlayerProps {
  externalPause?: boolean
}

export function MusicPlayer({ externalPause = false }: MusicPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const playerRef = useRef<YTPlayer | null>(null)
  const readyRef = useRef(false)
  const unlockedRef = useRef(false)

  const [isPlaying, setIsPlaying] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [needsGesture, setNeedsGesture] = useState(true)

  // Load YouTube IFrame API once and create hidden official looping player
  useEffect(() => {
    let cancelled = false

    const initPlayer = () => {
      if (cancelled || !containerRef.current || !window.YT?.Player) return
      playerRef.current = new window.YT.Player(containerRef.current, {
        videoId: YT_VIDEO_ID,
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          loop: 1,
          playlist: YT_VIDEO_ID,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return
            readyRef.current = true
            e.target.setVolume(75)
            // Try immediate autoplay (may be blocked by browser policy until first gesture)
            try {
              e.target.playVideo()
            } catch {
              // handled by first-gesture unlock
            }
          },
          onStateChange: (e) => {
            if (cancelled) return
            const state = e.data
            if (state === 1) {
              setIsPlaying(true)
              setNeedsGesture(false)
            } else if (state === 2) {
              setIsPlaying(false)
            } else if (state === 0) {
              // Extra safeguard to guarantee seamless looping
              try {
                playerRef.current?.playVideo()
              } catch {
                // ignore
              }
            }
          },
        },
      })
    }

    if (window.YT?.Player) {
      initPlayer()
    } else {
      const prevCallback = window.onYouTubeIframeAPIReady
      window.onYouTubeIframeAPIReady = () => {
        prevCallback?.()
        initPlayer()
      }
      if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
        const tag = document.createElement('script')
        tag.src = 'https://www.youtube.com/iframe_api'
        document.head.appendChild(tag)
      }
    }

    return () => {
      cancelled = true
      try {
        playerRef.current?.destroy()
      } catch {
        // ignore
      }
      playerRef.current = null
      readyRef.current = false
    }
  }, [])

  // Unlock playback on first user click/tap anywhere if browser blocked autoplay
  useEffect(() => {
    const unlock = () => {
      if (unlockedRef.current || externalPause) return
      if (!readyRef.current || !playerRef.current) return
      unlockedRef.current = true
      try {
        playerRef.current.unMute()
        playerRef.current.setVolume(75)
        playerRef.current.playVideo()
        setIsMuted(false)
        setNeedsGesture(false)
      } catch {
        // ignore
      }
    }

    window.addEventListener('pointerdown', unlock, { passive: true, once: true })
    window.addEventListener('keydown', unlock, { passive: true, once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [externalPause])

  // Respect external pause (e.g. if user loads a custom local MP3 in Resumen)
  useEffect(() => {
    if (!readyRef.current || !playerRef.current) return
    if (externalPause) {
      try {
        playerRef.current.pauseVideo()
      } catch {
        // ignore
      }
    }
  }, [externalPause])

  const togglePlay = () => {
    unlockedRef.current = true
    const p = playerRef.current
    if (!p || !readyRef.current) return
    try {
      if (isPlaying) {
        p.pauseVideo()
      } else {
        p.unMute()
        setIsMuted(false)
        p.playVideo()
        setNeedsGesture(false)
      }
    } catch {
      // ignore
    }
  }

  const toggleMute = () => {
    const p = playerRef.current
    if (!p || !readyRef.current) return
    try {
      if (isMuted) {
        p.unMute()
        setIsMuted(false)
      } else {
        p.mute()
        setIsMuted(true)
      }
    } catch {
      // ignore
    }
  }

  return (
    <footer className="music-footer">
      {/* Official YouTube player kept tiny & off-flow so streaming & looping are authorized by YouTube */}
      <div className="yt-hidden-host" aria-hidden="true">
        <div ref={containerRef} />
      </div>

      <div className={`music-dock ${needsGesture && !isPlaying ? 'music-pulse' : ''}`}>
        <Music size={14} color="#d9a76a" className="music-icon" />
        <div className="music-info">
          <span className="music-title">Apocalyptica — Nothing Else Matters</span>
          <span className="music-sub">
            {isPlaying ? 'En bucle · YouTube oficial' : 'Toca ▶ para iniciar música'}
          </span>
        </div>
        <button className="icon-btn music-btn" onClick={togglePlay} title={isPlaying ? 'Pausar música' : 'Reproducir música'}>
          {isPlaying ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <button className="icon-btn music-btn" onClick={toggleMute} title={isMuted ? 'Activar sonido' : 'Silenciar'}>
          {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
        <a
          className="icon-btn music-btn"
          href={YT_WATCH_URL}
          target="_blank"
          rel="noreferrer"
          title="Abrir en YouTube"
        >
          <ExternalLink size={13} />
        </a>
      </div>
    </footer>
  )
}
