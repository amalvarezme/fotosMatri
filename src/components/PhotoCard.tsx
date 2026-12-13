import { memo } from 'react'
import { Check, Star } from 'lucide-react'
import type { PhotoItem } from '../types'

interface PhotoCardProps {
  photo: PhotoItem
  isSelected: boolean
  badge?: string | null
  metaRight: string
  onOpen: (photo: PhotoItem) => void
  onToggleSelect: (id: string) => void
}

export const PhotoCard = memo(function PhotoCard({
  photo,
  isSelected,
  badge,
  metaRight,
  onOpen,
  onToggleSelect,
}: PhotoCardProps) {
  return (
    <div
      className={`photo-card ${isSelected ? 'selected' : ''}`}
      onClick={() => onOpen(photo)}
    >
      <div className="photo-thumb-wrap">
        <img src={photo.thumb} alt={photo.name} loading="lazy" decoding="async" />
        {badge && <span className="rank-badge">{badge}</span>}
        <button
          className={`select-fab ${isSelected ? 'selected' : ''}`}
          title={isSelected ? 'Quitar de selección' : 'Agregar a selección'}
          onClick={(e) => {
            e.stopPropagation()
            onToggleSelect(photo.id)
          }}
        >
          {isSelected ? <Check size={14} /> : <Star size={14} />}
        </button>
      </div>
      <div className="photo-card-body">
        <div className="photo-card-name">{photo.name}</div>
        <div className="photo-card-meta">
          <span>{photo.category}</span>
          <span>{metaRight}</span>
        </div>
      </div>
    </div>
  )
})
