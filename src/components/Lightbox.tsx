import { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Compass, ExternalLink, Sparkles, Star, X } from 'lucide-react'
import type { PhotoItem } from '../types'

interface LightboxProps {
  photo: PhotoItem
  isSelected: boolean
  hasPrev: boolean
  hasNext: boolean
  onClose: () => void
  onPrev: () => void
  onNext: () => void
  onToggleSelect: (id: string) => void
  onLocateInMap: (photo: PhotoItem) => void
  onHighlightCluster: (cluster: number) => void
}

export function Lightbox({
  photo,
  isSelected,
  hasPrev,
  hasNext,
  onClose,
  onPrev,
  onNext,
  onToggleSelect,
  onLocateInMap,
  onHighlightCluster,
}: LightboxProps) {
  const [highResLoaded, setHighResLoaded] = useState(false)

  useEffect(() => {
    setHighResLoaded(false)
  }, [photo.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft' && hasPrev) onPrev()
      if (e.key === 'ArrowRight' && hasNext) onNext()
      if (e.key === ' ') {
        e.preventDefault()
        onToggleSelect(photo.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onPrev, onNext, hasPrev, hasNext, onToggleSelect, photo.id])

  return (
    <div className="lightbox-backdrop" onClick={onClose}>
      <div className="lightbox-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-media">
          <img
            src={highResLoaded ? photo.previewUrl : photo.thumb}
            alt={photo.name}
            style={{ filter: highResLoaded ? 'none' : 'blur(1px)', transition: 'filter 0.2s ease' }}
          />
          {/* Preload high-res Drive thumbnail */}
          <img
            src={photo.previewUrl}
            alt=""
            style={{ display: 'none' }}
            onLoad={() => setHighResLoaded(true)}
          />

          {hasPrev && (
            <button className="lightbox-nav prev" onClick={onPrev} title="Anterior (←)">
              <ChevronLeft size={20} />
            </button>
          )}
          {hasNext && (
            <button className="lightbox-nav next" onClick={onNext} title="Siguiente (→)">
              <ChevronRight size={20} />
            </button>
          )}
        </div>

        <aside className="lightbox-side">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ margin: 0, fontFamily: 'var(--font-serif)', fontSize: '1.35rem', lineHeight: 1.15 }}>
                {photo.category}
              </h3>
              <p
                style={{
                  margin: '4px 0 0',
                  fontSize: '0.76rem',
                  color: 'var(--muted)',
                  wordBreak: 'break-all',
                }}
              >
                {photo.name}
              </p>
            </div>
            <button className="icon-btn" onClick={onClose} title="Cerrar (Esc)">
              <X size={16} />
            </button>
          </div>

          <button
            className={isSelected ? 'btn btn-gold' : 'btn'}
            style={{ width: '100%', padding: '10px 14px' }}
            onClick={() => onToggleSelect(photo.id)}
          >
            {isSelected ? <Check size={16} /> : <Star size={16} />}
            {isSelected ? 'Incluida en las 60 elegidas' : 'Agregar a las 60 elegidas'}
          </button>

          <div className="meta-table">
            <div className="meta-cell">
              <span>Serie</span>
              <strong>{photo.series}</strong>
            </div>
            <div className="meta-cell">
              <span>Score</span>
              <strong>{Math.round(photo.score * 100)} / 100</strong>
            </div>
            <div className="meta-cell">
              <span>Nitidez</span>
              <strong>{Math.round(photo.sharpness * 100)}%</strong>
            </div>
            <div className="meta-cell">
              <span>Enfoque</span>
              <strong>{photo.faces > 0 ? 'Retrato' : 'Escena'}</strong>
            </div>
            <div className="meta-cell">
              <span>Grupo UMAP</span>
              <strong>#{photo.cluster + 1}</strong>
            </div>
            <div className="meta-cell">
              <span>Ranking auto</span>
              <strong>{photo.pickRank ? `#${photo.pickRank} / 60` : '—'}</strong>
            </div>
            {photo.capturedAt && (
              <div className="meta-cell" style={{ gridColumn: '1 / -1' }}>
                <span>Fecha y hora</span>
                <strong>{photo.capturedAt.replace('T', ' ')}</strong>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'auto' }}>
            <button
              className="btn"
              onClick={() => {
                onLocateInMap(photo)
                onClose()
              }}
            >
              <Compass size={15} />
              Ubicar en mapa UMAP
            </button>
            <button
              className="btn"
              onClick={() => {
                onHighlightCluster(photo.fineCluster)
                onLocateInMap(photo)
                onClose()
              }}
            >
              <Sparkles size={15} />
              Resaltar fotos similares
            </button>
            <a className="btn" href={photo.driveUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={15} />
              Abrir original en Drive
            </a>
          </div>
          <p style={{ margin: 0, fontSize: '0.68rem', color: 'var(--muted)' }}>
            Atajos: ← / → navegar · Espacio elegir · Esc cerrar
          </p>
        </aside>
      </div>
    </div>
  )
}
