import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minus, Plus, RotateCcw, Sparkles } from 'lucide-react'
import { getCategoryColor, getClusterColor, getSeriesColor } from '../colors'
import type { ColorMode, PhotoItem } from '../types'

interface UmapCanvasProps {
  photos: PhotoItem[]
  filteredIds: Set<string>
  selectedIds: Set<string>
  colorMode: ColorMode
  overlayCount: number
  showSelectedOnlyOverlay: boolean
  highlightCluster: number | null
  focusPhotoId: string | null
  onClearFocus: () => void
  onResetGrouping: () => void
  onToggleSelect: (id: string) => void
  onSelectPhoto: (photo: PhotoItem) => void
}

interface ViewState {
  scale: number
  tx: number
  ty: number
}

const MIN_SCALE = 0.5
const MAX_SCALE = 25

function getPhotoColor(p: PhotoItem, mode: ColorMode): string {
  if (mode === 'series') return getSeriesColor(p.series)
  if (mode === 'cluster') return getClusterColor(p.cluster)
  return getCategoryColor(p.category)
}

export function UmapCanvas({
  photos,
  filteredIds,
  selectedIds,
  colorMode,
  overlayCount,
  showSelectedOnlyOverlay,
  highlightCluster,
  focusPhotoId,
  onClearFocus,
  onResetGrouping,
  onToggleSelect,
  onSelectPhoto,
}: UmapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imgCacheRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const rafRef = useRef<number | null>(null)

  const [size, setSize] = useState({ width: 800, height: 600 })
  const [view, setView] = useState<ViewState>({ scale: 1, tx: 0, ty: 0 })
  const [hovered, setHovered] = useState<{ photo: PhotoItem; mx: number; my: number } | null>(null)
  const [lastTouched, setLastTouched] = useState<PhotoItem | null>(null)
  const [imgTick, setImgTick] = useState(0)

  const dragRef = useRef<{
    active: boolean
    moved: boolean
    startX: number
    startY: number
    startTx: number
    startTy: number
  }>({ active: false, moved: false, startX: 0, startY: 0, startTx: 0, startTy: 0 })

  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchRef = useRef<{ dist: number; scale: number; tx: number; ty: number; mx: number; my: number } | null>(null)
  const viewRef = useRef<ViewState>(view)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)

  useEffect(() => {
    viewRef.current = view
  }, [view])

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, Math.floor(entry.contentRect.width))
        const h = Math.max(100, Math.floor(entry.contentRect.height))
        setSize({ width: w, height: h })
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Coordinate mapping helper
  const baseScale = useMemo(() => Math.min(size.width, size.height) * 0.42, [size])

  const worldToScreen = useCallback(
    (wx: number, wy: number, v: ViewState) => {
      const cx = size.width / 2 + v.tx
      const cy = size.height / 2 + v.ty
      return {
        sx: cx + wx * baseScale * v.scale,
        sy: cy - wy * baseScale * v.scale,
      }
    },
    [size, baseScale],
  )

  // Center on a specific photo when requested (e.g. "Ubicar en mapa")
  useEffect(() => {
    if (!focusPhotoId) return
    const p = photos.find((x) => x.id === focusPhotoId)
    if (!p) {
      onClearFocus()
      return
    }
    const targetScale = Math.max(view.scale, 3.2)
    setView({
      scale: targetScale,
      tx: -p.x * baseScale * targetScale,
      ty: p.y * baseScale * targetScale,
    })
    onClearFocus()
  }, [focusPhotoId, photos, baseScale, view.scale, onClearFocus])

  // Decide which photos get thumbnail overlays at current zoom & viewport.
  // Zoomed out: keep the overview clean (60 selected + initial 60).
  // Zoomed in (> 1.25x): progressively reveal ALL photos inside the visible zone!
  const overlayPhotos = useMemo(() => {
    const matching = photos.filter((p) => filteredIds.has(p.id))
    const margin = 100
    const isInViewport = (p: PhotoItem) => {
      const { sx, sy } = worldToScreen(p.x, p.y, view)
      return sx >= -margin && sx <= size.width + margin && sy >= -margin && sy <= size.height + margin
    }

    const baseSelected = matching.filter((p) => selectedIds.has(p.id) || p.selected)
    const zoomedIn = view.scale > 1.25

    const sortByRelevance = (list: PhotoItem[]) =>
      [...list].sort((a, b) => {
        const aSel = selectedIds.has(a.id) ? 1 : 0
        const bSel = selectedIds.has(b.id) ? 1 : 0
        if (aSel !== bSel) return bSel - aSel
        const aDef = a.selected ? 1 : 0
        const bDef = b.selected ? 1 : 0
        if (aDef !== bDef) return bDef - aDef
        return b.score - a.score
      })

    if (!showSelectedOnlyOverlay) {
      const visible = matching.filter(isInViewport)
      const zoomBonus = zoomedIn ? Math.floor((view.scale - 1.15) * 110) : 0
      const limit = Math.min(visible.length, Math.max(overlayCount, 60) + zoomBonus, 400)
      return sortByRelevance(visible).slice(0, limit)
    }

    if (!zoomedIn) {
      return sortByRelevance(baseSelected)
    }

    // Zoomed in: always keep visible selected photos + progressively add nearby non-selected photos in view
    const visibleSelected = baseSelected.filter(isInViewport)
    const visibleOthers = matching.filter((p) => !selectedIds.has(p.id) && !p.selected && isInViewport(p))
    const extraCount = Math.min(
      visibleOthers.length,
      Math.floor(Math.pow(view.scale - 1.15, 1.35) * 75),
      350,
    )
    const pickedOthers = sortByRelevance(visibleOthers).slice(0, extraCount)
    return [...sortByRelevance(visibleSelected), ...pickedOthers]
  }, [photos, filteredIds, selectedIds, overlayCount, showSelectedOnlyOverlay, view, size.width, size.height, worldToScreen])

  // Lazy load thumbnail images for overlaid photos
  useEffect(() => {
    const cache = imgCacheRef.current
    let cancelled = false
    for (const p of overlayPhotos) {
      if (cache.has(p.id)) continue
      const img = new Image()
      img.decoding = 'async'
      img.onload = () => {
        if (!cancelled) setImgTick((t) => t + 1)
      }
      img.src = p.thumb
      cache.set(p.id, img)
    }
    return () => {
      cancelled = true
    }
  }, [overlayPhotos])

  // Draw canvas
  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (canvas.width !== size.width * dpr || canvas.height !== size.height * dpr) {
      canvas.width = size.width * dpr
      canvas.height = size.height * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.width, size.height)

    // Subtle concentric guide rings
    const origin = worldToScreen(0, 0, view)
    ctx.save()
    ctx.strokeStyle = 'rgba(244, 239, 234, 0.035)'
    ctx.lineWidth = 1
    for (const r of [0.4, 0.8, 1.2]) {
      ctx.beginPath()
      ctx.arc(origin.sx, origin.sy, r * baseScale * view.scale, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()

    // 1. Background dots for ALL photos
    for (const p of photos) {
      const isMatch = filteredIds.has(p.id)
      const isSel = selectedIds.has(p.id)
      const inHighlight = highlightCluster === null || p.fineCluster === highlightCluster
      const { sx, sy } = worldToScreen(p.x, p.y, view)
      if (sx < -20 || sx > size.width + 20 || sy < -20 || sy > size.height + 20) continue

      const color = getPhotoColor(p, colorMode)
      ctx.beginPath()
      const radius = isSel ? Math.max(4.5, Math.min(7, 3.8 + view.scale * 0.45)) : Math.max(2.6, Math.min(4.8, 2.3 + view.scale * 0.35))
      ctx.arc(sx, sy, radius, 0, Math.PI * 2)

      if (!isMatch || !inHighlight) {
        ctx.globalAlpha = 0.09
      } else if (isSel) {
        ctx.globalAlpha = 0.95
      } else {
        ctx.globalAlpha = 0.62
      }
      ctx.fillStyle = color
      ctx.fill()

      if (isSel && isMatch && inHighlight) {
        ctx.globalAlpha = 0.95
        ctx.strokeStyle = '#22c55e'
        ctx.lineWidth = 1.8
        ctx.stroke()
      }
    }

    ctx.globalAlpha = 1

    // 2. Draw thumbnail overlays (back-to-front so selected photos sit on top)
    // Non-overlapping spacing so photos remain clearly legible at every zoom level.
    const thumbBase = Math.max(20, Math.min(47, 17 + view.scale * 4.7))
    const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
    const toDraw: Array<{ p: PhotoItem; sx: number; sy: number; w: number; h: number; isSel: boolean }> = []

    const cache = imgCacheRef.current
    const pad = Math.max(4, Math.min(8, 3.5 + view.scale * 0.4))
    for (const p of overlayPhotos) {
      const inHighlight = highlightCluster === null || p.fineCluster === highlightCluster
      if (!inHighlight) continue
      const img = cache.get(p.id)
      if (!img || !img.complete || img.naturalWidth === 0) continue

      const { sx, sy } = worldToScreen(p.x, p.y, view)
      if (sx < -80 || sx > size.width + 80 || sy < -80 || sy > size.height + 80) continue

      const isSel = selectedIds.has(p.id)
      const aspect = Math.max(0.68, Math.min(1.5, p.aspect || 1.33))
      const base = isSel ? thumbBase * 1.06 : thumbBase * 0.9
      const w = aspect >= 1 ? base * aspect * 0.82 : base * 0.82
      const h = aspect >= 1 ? base * 0.82 : (base / aspect) * 0.82

      const box = { x1: sx - w / 2 - pad, y1: sy - h / 2 - pad, x2: sx + w / 2 + pad, y2: sy + h / 2 + pad }
      const collides = placedBoxes.some(
        (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2),
      )
      if (collides) continue
      placedBoxes.push(box)
      toDraw.push({ p, sx, sy, w, h, isSel })
    }

    // Store hit boxes for pointer hover/click
    hitBoxesRef.current = toDraw

    // Draw non-selected first, selected last
    const ordered = [...toDraw].sort((a, b) => Number(a.isSel) - Number(b.isSel))
    for (const item of ordered) {
      const { p, sx, sy, w, h, isSel } = item
      const img = cache.get(p.id)
      if (!img) continue
      const isHover = hovered?.photo.id === p.id
      const drawW = isHover ? w * 1.16 : w
      const drawH = isHover ? h * 1.16 : h
      const x = sx - drawW / 2
      const y = sy - drawH / 2
      const r = 6

      ctx.save()
      ctx.shadowColor = isHover ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.5)'
      ctx.shadowBlur = isHover ? 18 : 9
      ctx.shadowOffsetY = 3

      ctx.beginPath()
      ctx.roundRect(x, y, drawW, drawH, r)
      ctx.fillStyle = '#14110e'
      ctx.fill()
      ctx.restore()

      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x, y, drawW, drawH, r)
      ctx.clip()
      ctx.drawImage(img, x, y, drawW, drawH)
      ctx.restore()

      ctx.beginPath()
      ctx.roundRect(x, y, drawW, drawH, r)
      ctx.lineWidth = isHover ? 3 : isSel ? 2.6 : 1.2
      ctx.strokeStyle = isHover ? (isSel ? '#4ade80' : '#f4efea') : isSel ? '#22c55e' : 'rgba(244, 239, 234, 0.35)'
      ctx.stroke()

      if (isSel) {
        const badgeR = Math.max(3.8, Math.min(5.8, drawW * 0.17))
        const bx = x + drawW - badgeR * 0.3
        const by = y + badgeR * 0.3
        ctx.save()
        ctx.beginPath()
        ctx.arc(bx, by, badgeR, 0, Math.PI * 2)
        ctx.fillStyle = '#22c55e'
        ctx.fill()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#0e0d0c'
        ctx.stroke()
        // Checkmark stroke
        ctx.beginPath()
        ctx.moveTo(bx - badgeR * 0.42, by + badgeR * 0.02)
        ctx.lineTo(bx - badgeR * 0.1, by + badgeR * 0.34)
        ctx.lineTo(bx + badgeR * 0.44, by - badgeR * 0.32)
        ctx.strokeStyle = '#062611'
        ctx.lineWidth = 1.2
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.stroke()
        ctx.restore()
      }
    }
  }, [photos, filteredIds, selectedIds, colorMode, overlayPhotos, highlightCluster, hovered, size, view, baseScale, worldToScreen, imgTick])

  const hitBoxesRef = useRef<Array<{ p: PhotoItem; sx: number; sy: number; w: number; h: number; isSel: boolean }>>([])

  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(draw)
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [draw])

  // Find photo under mouse
  const findHit = useCallback(
    (mx: number, my: number): PhotoItem | null => {
      // Check overlaid thumbnails first (topmost first)
      const boxes = hitBoxesRef.current
      for (let i = boxes.length - 1; i >= 0; i--) {
        const b = boxes[i]
        if (mx >= b.sx - b.w / 2 && mx <= b.sx + b.w / 2 && my >= b.sy - b.h / 2 && my <= b.sy + b.h / 2) {
          return b.p
        }
      }
      // Fallback: nearest dot
      let best: PhotoItem | null = null
      let bestDist = 11
      for (const p of photos) {
        if (!filteredIds.has(p.id)) continue
        const { sx, sy } = worldToScreen(p.x, p.y, view)
        const d = Math.hypot(mx - sx, my - sy)
        if (d < bestDist) {
          bestDist = d
          best = p
        }
      }
      return best
    },
    [photos, filteredIds, worldToScreen, view],
  )

  // Non-passive wheel & touch listeners so mobile browsers (iOS Safari / WhatsApp / Android)
  // never hijack pinch-zoom or drag gestures on the canvas.
  useEffect(() => {
    const el = containerRef.current
    const canvas = canvasRef.current
    if (!el || !canvas) return

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18
      setView((prev) => {
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor))
        const ratio = nextScale / prev.scale
        const cx = size.width / 2
        const cy = size.height / 2
        const nextTx = mx - cx - (mx - cx - prev.tx) * ratio
        const nextTy = my - cy - (my - cy - prev.ty) * ratio
        return { scale: nextScale, tx: nextTx, ty: nextTy }
      })
    }

    const onTouchBlock = (e: TouchEvent) => {
      e.preventDefault()
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('touchstart', onTouchBlock, { passive: false })
    canvas.addEventListener('touchmove', onTouchBlock, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('touchstart', onTouchBlock)
      canvas.removeEventListener('touchmove', onTouchBlock)
    }
  }, [size.width, size.height])

  const handleDoubleClick = (e: React.MouseEvent) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    setView((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * 1.8))
      const ratio = nextScale / prev.scale
      const cx = size.width / 2
      const cy = size.height / 2
      const nextTx = mx - cx - (mx - cx - prev.tx) * ratio
      const nextTy = my - cy - (my - cy - prev.ty) * ratio
      return { scale: nextScale, tx: nextTx, ty: nextTy }
    })
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore if capture is unavailable
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const curView = viewRef.current

    if (activePointersRef.current.size === 2) {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return
      const pts = [...activePointersRef.current.values()]
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      const mx = (pts[0].x + pts[1].x) / 2 - rect.left
      const my = (pts[0].y + pts[1].y) / 2 - rect.top
      pinchRef.current = { dist, scale: curView.scale, tx: curView.tx, ty: curView.ty, mx, my }
      dragRef.current.active = false
      dragRef.current.moved = true
      setHovered(null)
      return
    }

    pinchRef.current = null
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      startTx: curView.tx,
      startTy: curView.ty,
    }
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }

    if (activePointersRef.current.size === 2 && pinchRef.current) {
      const pts = [...activePointersRef.current.values()]
      const newDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top
      const p = pinchRef.current
      if (p.dist > 10) {
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, p.scale * (newDist / p.dist)))
        const ratio = nextScale / p.scale
        const cx = size.width / 2
        const cy = size.height / 2
        const nextTx = midX - cx - (p.mx - cx - p.tx) * ratio
        const nextTy = midY - cy - (p.my - cy - p.ty) * ratio
        setView({ scale: nextScale, tx: nextTx, ty: nextTy })
      }
      return
    }

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX
      const dy = e.clientY - dragRef.current.startY
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true
      }
      setView((prev) => ({
        ...prev,
        tx: dragRef.current.startTx + dx,
        ty: dragRef.current.startTy + dy,
      }))
      setHovered(null)
      return
    }

    if (e.pointerType !== 'mouse') return
    const hit = findHit(mx, my)
    if (hit) {
      setHovered({ photo: hit, mx: e.clientX, my: e.clientY })
    } else {
      setHovered(null)
    }
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId)

    // Smoothly transition from 2-finger pinch back to 1-finger pan without freezing
    if (activePointersRef.current.size === 1 && pinchRef.current) {
      pinchRef.current = null
      const remaining = [...activePointersRef.current.values()][0]
      const curView = viewRef.current
      dragRef.current = {
        active: true,
        moved: true,
        startX: remaining.x,
        startY: remaining.y,
        startTx: curView.tx,
        startTy: curView.ty,
      }
      return
    }

    if (activePointersRef.current.size < 2) {
      pinchRef.current = null
    }
    if (!dragRef.current.active) return
    const moved = dragRef.current.moved
    dragRef.current.active = false

    if (!moved && e.type !== 'pointercancel') {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top

      // Double-tap zoom support for one-handed touch navigation
      if (e.pointerType !== 'mouse') {
        const now = Date.now()
        const last = lastTapRef.current
        if (last && now - last.time < 280 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 36) {
          lastTapRef.current = null
          setView((prev) => {
            const nextScale = prev.scale > 2.2 ? 1 : Math.min(MAX_SCALE, prev.scale * 2)
            if (nextScale === 1) return { scale: 1, tx: 0, ty: 0 }
            const ratio = nextScale / prev.scale
            const cx = size.width / 2
            const cy = size.height / 2
            return {
              scale: nextScale,
              tx: mx - cx - (mx - cx - prev.tx) * ratio,
              ty: my - cy - (my - cy - prev.ty) * ratio,
            }
          })
          return
        }
        lastTapRef.current = { time: now, x: e.clientX, y: e.clientY }
      }

      const hit = findHit(mx, my)
      if (hit) {
        onToggleSelect(hit.id)
        setLastTouched(hit)
      }
    }
  }

  const zoomBy = (factor: number) => {
    setView((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor))
      const ratio = nextScale / prev.scale
      return { scale: nextScale, tx: prev.tx * ratio, ty: prev.ty * ratio }
    })
  }

  const setZoomAbsolute = (targetScale: number) => {
    setView((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetScale))
      const ratio = nextScale / prev.scale
      return { scale: nextScale, tx: prev.tx * ratio, ty: prev.ty * ratio }
    })
  }

  const resetView = () => setView({ scale: 1, tx: 0, ty: 0 })

  // Compute safe tooltip position
  const tooltipStyle = hovered
    ? {
        left: Math.min(window.innerWidth - 226, hovered.mx + 16),
        top: Math.max(12, Math.min(window.innerHeight - 230, hovered.my - 20)),
      }
    : undefined

  return (
    <div
      ref={containerRef}
      className="umap-stage"
      onDoubleClick={handleDoubleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return
        activePointersRef.current.delete(e.pointerId)
        dragRef.current.active = false
        setHovered(null)
      }}
    >
      <canvas ref={canvasRef} className="umap-canvas" />

      <div className="umap-floating-badge">
        <Sparkles size={13} color="#d9a76a" />
        <span>
          <strong>{filteredIds.size}</strong> fotos · <strong>{overlayPhotos.length}</strong> en mapa ·{' '}
          <strong>{view.scale.toFixed(1)}×</strong>
        </span>
        <button
          className="umap-reset-chip"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            resetView()
            onResetGrouping()
          }}
          title="Reiniciar agrupamiento, filtros, zoom y selección inicial de 60 fotos"
        >
          <RotateCcw size={12} />
          <span>Reiniciar</span>
        </button>
      </div>

      <div className="umap-hint desktop-hint">Clic en foto para seleccionar/deseleccionar · Rueda para zoom · Arrastra para mover</div>
      <div className="umap-hint mobile-hint">Toca para elegir · Pellizca para zoom · Arrastra para mover</div>

      {lastTouched && (
        <div className="umap-last-toast" onPointerDown={(e) => e.stopPropagation()}>
          <img src={lastTouched.thumb} alt={lastTouched.name} />
          <div className="umap-last-info">
            <span className="umap-last-name">{lastTouched.name}</span>
            <span className={selectedIds.has(lastTouched.id) ? 'umap-last-state is-selected' : 'umap-last-state'}>
              {selectedIds.has(lastTouched.id) ? '✓ Seleccionada' : 'Deseleccionada'}
            </span>
          </div>
          <button className="btn" style={{ padding: '5px 9px', fontSize: '0.72rem' }} onClick={() => onSelectPhoto(lastTouched)}>
            Ver
          </button>
          <button className="icon-btn" style={{ width: 26, height: 26, padding: 0 }} onClick={() => setLastTouched(null)} title="Cerrar">
            ×
          </button>
        </div>
      )}

      <div className="umap-controls umap-zoom-bar" onPointerDown={(e) => e.stopPropagation()}>
        <button className="icon-btn" title="Alejar" onClick={() => zoomBy(1 / 1.35)}>
          <Minus size={15} />
        </button>
        <input
          className="umap-zoom-slider"
          type="range"
          min={MIN_SCALE}
          max={MAX_SCALE}
          step={0.1}
          value={view.scale}
          onChange={(e) => setZoomAbsolute(Number(e.target.value))}
          aria-label="Nivel de zoom del mapa UMAP"
        />
        <button className="icon-btn" title="Acercar" onClick={() => zoomBy(1.35)}>
          <Plus size={15} />
        </button>
        <span className="umap-zoom-readout">{Math.round(view.scale * 100)}%</span>
        <button className="icon-btn" title="Centrar y restablecer vista" onClick={resetView}>
          <Maximize2 size={14} />
        </button>
      </div>

      {hovered && (
        <div className="tooltip" style={tooltipStyle}>
          <img src={hovered.photo.thumb} alt={hovered.photo.name} />
          <div className="tooltip-title">{hovered.photo.name}</div>
          <div className="tooltip-meta">
            <span>{hovered.photo.category}</span>
            <span>{hovered.photo.series}</span>
          </div>
          <div className="tooltip-meta">
            <span>Nitidez {Math.round(hovered.photo.sharpness * 100)}%</span>
            <span>{hovered.photo.faces > 0 ? 'Personas / retrato' : 'Escena / detalle'}</span>
          </div>
          {selectedIds.has(hovered.photo.id) && (
            <div className="pill-green">✓ Seleccionada (clic para quitar)</div>
          )}
        </div>
      )}
    </div>
  )
}
