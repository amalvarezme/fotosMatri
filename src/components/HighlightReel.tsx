import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Music,
  Pause,
  Play,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { BalladSynth } from '../audio/balladSynth'
import type { PhotoItem } from '../types'

interface HighlightReelProps {
  photos: PhotoItem[]
  onInspect: (photo: PhotoItem) => void
  onCustomAudioChange?: (active: boolean) => void
}

const STORY_ORDER = [
  'Preparativos',
  'Detalles y decoración',
  'Ceremonia',
  'Familia y grupos',
  'Retrato novios',
  'Recepción y brindis',
  'Fiesta y baile',
]

export function HighlightReel({ photos, onInspect, onCustomAudioChange }: HighlightReelProps) {
  const [scope, setScope] = useState<'highlights' | 'all60'>('all60')
  const [durationMs, setDurationMs] = useState(3500)
  const [playing, setPlaying] = useState(true)
  const [index, setIndex] = useState(0)
  const [prevIndex, setPrevIndex] = useState<number | null>(null)
  const [fadeId, setFadeId] = useState(0)

  const [musicEnabled, setMusicEnabled] = useState(false)
  const [customAudioUrl, setCustomAudioUrl] = useState<string | null>(null)
  const [customAudioName, setCustomAudioName] = useState<string | null>(null)

  const synthRef = useRef<BalladSynth | null>(null)
  const audioElRef = useRef<HTMLAudioElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Order photos chronologically by capture date/time when available, else by wedding story arc
  const slides = useMemo(() => {
    const hasDates = photos.some((p) => Boolean(p.capturedAt))
    if (scope === 'all60' && hasDates) {
      return [...photos].sort((a, b) => {
        if (a.capturedAt && b.capturedAt) return a.capturedAt.localeCompare(b.capturedAt)
        if (a.capturedAt) return -1
        if (b.capturedAt) return 1
        return b.score - a.score
      })
    }

    const ordered: PhotoItem[] = []
    for (const cat of STORY_ORDER) {
      const group = photos
        .filter((p) => p.category === cat)
        .sort((a, b) => b.score - a.score)
      ordered.push(...(scope === 'highlights' ? group.slice(0, 3) : group))
    }
    // Append any remaining categories not in STORY_ORDER
    const seen = new Set(ordered.map((p) => p.id))
    for (const p of photos) {
      if (!seen.has(p.id)) ordered.push(p)
    }
    return ordered
  }, [photos, scope])

  const goToIndex = (nextIdx: number) => {
    setIndex((cur) => {
      if (nextIdx === cur || slides.length === 0) return cur
      setPrevIndex(cur)
      setFadeId((n) => n + 1)
      return (nextIdx + slides.length) % slides.length
    })
  }

  useEffect(() => {
    setIndex((cur) => (slides.length === 0 ? 0 : Math.min(cur, slides.length - 1)))
    setPrevIndex(null)
  }, [scope, slides.length])

  // Clear outgoing layer after crossfade completes
  useEffect(() => {
    if (prevIndex === null) return
    const t = window.setTimeout(() => setPrevIndex(null), 1200)
    return () => window.clearTimeout(t)
  }, [prevIndex, fadeId])

  // Auto-advance timer
  useEffect(() => {
    if (!playing || slides.length <= 1) return
    const id = window.setInterval(() => {
      setIndex((cur) => {
        setPrevIndex(cur)
        setFadeId((n) => n + 1)
        return (cur + 1) % slides.length
      })
    }, durationMs)
    return () => window.clearInterval(id)
  }, [playing, slides.length, durationMs])

  // Preload next slide's high-res Drive image
  useEffect(() => {
    if (slides.length === 0) return
    const next = slides[(index + 1) % slides.length]
    const img = new Image()
    img.src = next.previewUrl
  }, [index, slides])

  // Clean up audio on unmount
  useEffect(() => {
    return () => {
      synthRef.current?.dispose()
      synthRef.current = null
      if (customAudioUrl) URL.revokeObjectURL(customAudioUrl)
    }
  }, [customAudioUrl])

  // Sync audio playback with playing + musicEnabled state
  useEffect(() => {
    const shouldPlayAudio = playing && musicEnabled
    if (customAudioUrl && audioElRef.current) {
      synthRef.current?.stop()
      if (shouldPlayAudio) {
        audioElRef.current.play().catch(() => {})
      } else {
        audioElRef.current.pause()
      }
      return
    }

    if (audioElRef.current) {
      audioElRef.current.pause()
    }
    if (shouldPlayAudio) {
      if (!synthRef.current) synthRef.current = new BalladSynth()
      synthRef.current.start()
    } else {
      synthRef.current?.stop()
    }
  }, [playing, musicEnabled, customAudioUrl])

  const handleUploadAudio = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (customAudioUrl) URL.revokeObjectURL(customAudioUrl)
    const url = URL.createObjectURL(file)
    setCustomAudioUrl(url)
    setCustomAudioName(file.name)
    setMusicEnabled(true)
    setPlaying(true)
    onCustomAudioChange?.(true)
  }

  const clearCustomAudio = () => {
    if (customAudioUrl) URL.revokeObjectURL(customAudioUrl)
    setCustomAudioUrl(null)
    setCustomAudioName(null)
    setMusicEnabled(false)
    onCustomAudioChange?.(false)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const togglePlay = () => setPlaying((v) => !v)
  const goPrev = () => goToIndex(index - 1)
  const goNext = () => goToIndex(index + 1)

  if (slides.length === 0) {
    return (
      <div className="reel-wrap">
        <p style={{ color: 'var(--muted)' }}>No hay fotos seleccionadas para generar el resumen.</p>
      </div>
    )
  }

  const current = slides[index]
  const previous = prevIndex !== null ? slides[prevIndex] : null
  const progressPct = ((index + 1) / slides.length) * 100

  return (
    <div className="reel-scroll">
      <div className="reel-shell">
        <div className="reel-header">
          <div>
            <h2>Resumen cinematográfico</h2>
            <p>Secuencia automática ordenada por momento de la boda (Preparativos → Ceremonia → Retratos → Fiesta).</p>
          </div>
          <div className="reel-header-actions">
            <a className="btn btn-gold" href="./resumen_boda.gif" download="resumen_boda_angie_y_andres.gif">
              <Download size={14} />
              Descargar GIF
            </a>
          </div>
        </div>

        <div className="reel-stage">
          {/* Dual-layer ambient blurred background crossfade */}
          {previous && (
            <img
              key={`bg-out-${fadeId}-${previous.id}`}
              src={previous.thumb}
              alt=""
              className="reel-ambient-bg reel-bg-out"
              aria-hidden="true"
            />
          )}
          <img
            key={`bg-in-${fadeId}-${current.id}`}
            src={current.thumb}
            alt=""
            className="reel-ambient-bg reel-bg-in"
            aria-hidden="true"
          />
          <div className="reel-vignette" />

          {/* Outgoing slide softly dissolves out */}
          {previous && (
            <div
              key={`fg-out-${fadeId}-${previous.id}`}
              className="reel-frame reel-crossfade-out"
              aria-hidden="true"
            >
              <img
                src={previous.previewUrl}
                onError={(e) => { (e.currentTarget as HTMLImageElement).src = previous.thumb }}
                alt=""
              />
            </div>
          )}

          {/* Incoming slide softly dissolves in with subtle Ken Burns motion */}
          <div
            key={`fg-in-${fadeId}-${current.id}`}
            className={`reel-frame reel-crossfade-in ${playing ? 'ken-burns' : ''}`}
            style={{ animationDuration: `${durationMs + 1100}ms` }}
            onClick={() => onInspect(current)}
            title="Clic para abrir detalles"
          >
            <img
              src={current.previewUrl}
              onError={(e) => { (e.currentTarget as HTMLImageElement).src = current.thumb }}
              alt={current.name}
            />
          </div>

          <div className="reel-overlay-meta">
            <span className="reel-cat">{current.category}</span>
            <span className="reel-counter">
              {index + 1} / {slides.length}
            </span>
          </div>

          <button className="lightbox-nav prev" onClick={goPrev} title="Anterior">
            <ChevronLeft size={20} />
          </button>
          <button className="lightbox-nav next" onClick={goNext} title="Siguiente">
            <ChevronRight size={20} />
          </button>

          <div className="reel-progress-bar">
            <div className="reel-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        <div className="reel-controls">
          <div className="reel-ctrl-group">
            <button className="btn btn-gold" onClick={togglePlay}>
              {playing ? <Pause size={15} /> : <Play size={15} />}
              {playing ? 'Pausar' : 'Reproducir'}
            </button>
            <button
              className={`btn ${musicEnabled ? 'btn-active' : ''}`}
              onClick={() => setMusicEnabled((v) => !v)}
              title="Activar/silenciar música de fondo"
            >
              {musicEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              {musicEnabled ? 'Música ON' : 'Música OFF'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              style={{ display: 'none' }}
              onChange={handleUploadAudio}
            />
            <button
              className="btn"
              onClick={() => fileInputRef.current?.click()}
              title="Cargar tu propio archivo instrumental MP3/WAV localmente"
            >
              <Upload size={14} />
              {customAudioName ? 'Cambiar audio' : 'Cargar tu MP3'}
            </button>
            {customAudioName && (
              <button className="btn btn-ghost" onClick={clearCustomAudio}>
                Usar balada integrada
              </button>
            )}
          </div>

          <div className="reel-ctrl-group">
            <div className="segmented" style={{ minWidth: 164, gridTemplateColumns: '1fr 1fr' }}>
              <button className={scope === 'all60' ? 'active' : ''} onClick={() => setScope('all60')}>
                Todas ({photos.length})
              </button>
              <button className={scope === 'highlights' ? 'active' : ''} onClick={() => setScope('highlights')}>
                Resumen (~20)
              </button>
            </div>
            <select
              className="reel-select"
              value={durationMs}
              onChange={(e) => setDurationMs(Number(e.target.value))}
              aria-label="Duración por foto"
            >
              <option value={2200}>2.2s / foto</option>
              <option value={3500}>3.5s / foto</option>
              <option value={5000}>5.0s / foto</option>
            </select>
            <a className="btn" href={current.driveUrl} target="_blank" rel="noreferrer" title="Abrir en Drive">
              <ExternalLink size={14} />
            </a>
          </div>
        </div>

        <div className="reel-audio-note">
          <Music size={14} color="#d9a76a" />
          <span>
            {customAudioName ? (
              <>Reproduciendo audio local: <strong>{customAudioName}</strong></>
            ) : (
              <>
                Audio principal en bucle: <strong>Apocalyptica — Nothing Else Matters</strong> (reproductor oficial de YouTube en la barra inferior).
                También puedes activar la balada acústica alternativa (<strong>Música ON</strong>) o subir tu propio archivo con <strong>Cargar tu MP3</strong>.
              </>
            )}
          </span>
        </div>

        {/* Interactive scrubber thumbnails */}
        <div className="reel-strip">
          {slides.map((p, i) => (
            <button
              key={p.id}
              className={`reel-strip-item ${i === index ? 'active' : ''}`}
              onClick={() => goToIndex(i)}
              title={`${i + 1}. ${p.category} — ${p.name}`}
            >
              <img src={p.thumb} alt={p.name} loading="lazy" />
            </button>
          ))}
        </div>

        {customAudioUrl && <audio ref={audioElRef} src={customAudioUrl} loop />}
      </div>
    </div>
  )
}
