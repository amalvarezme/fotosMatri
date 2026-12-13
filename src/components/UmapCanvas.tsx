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
const MAX_CACHED_IMAGES = 240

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
  const viewSyncTimerRef = useRef<number | null>(null)

  const [size, setSize] = useState({ width: 800, height: 600 })
  const [view, setView] = useState<ViewState>({ scale: 1, tx: 0, ty: 0 })
  const [hovered, setHovered] = useState<{ photo: PhotoItem; mx: number; my: number } | null>(null)
  const [lastTouched, setLastTouched] = useState<PhotoItem | null>(null)

  const viewRef = useRef<ViewState>(view)
  const hoveredIdRef = useRef<string | null>(null)
  const sizeRef = useRef(size)
  const baseScaleRef = useRef(Math.min(size.width, size.height) * 0.42)
  const propsRef = useRef({
    photos,
    filteredIds,
    selectedIds,
    colorMode,
    overlayCount,
    showSelectedOnlyOverlay,
    highlightCluster,
  })

  propsRef.current = {
    photos,
    filteredIds,
    selectedIds,
    colorMode,
    overlayCount,
    showSelectedOnlyOverlay,
    highlightCluster,
  }
  sizeRef.current = size
  baseScaleRef.current = Math.min(size.width, size.height) * 0.42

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
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const hitBoxesRef = useRef<Array<{ p: PhotoItem; sx: number; sy: number; w: number; h: number; isSel: boolean }>>([])
  const drawnCountRef = useRef(0)

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, Math.floor(entry.contentRect.width))
        const h = Math.max(100, Math.floor(entry.contentRect.height))
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Pre-sorted photo pools so zooming/panning never re-sorts unnecessarily
  const sortedMatching = useMemo(() => {
    const list = photos.filter((p) => filteredIds.has(p.id))
    return list.sort((a, b) => {
      const aSel = selectedIds.has(a.id) ? 1 : 0
      const bSel = selectedIds.has(b.id) ? 1 : 0
      if (aSel !== bSel) return bSel - aSel
      const aDef = a.selected ? 1 : 0
      const bDef = b.selected ? 1 : 0
      if (aDef !== bDef) return bDef - aDef
      return b.score - a.score
    })
  }, [photos, filteredIds, selectedIds])

  const sortedMatchingRef = useRef(sortedMatching)
  sortedMatchingRef.current = sortedMatching

  const worldToScreen = useCallback((wx: number, wy: number, v: ViewState) => {
    const s = sizeRef.current
    const bs = baseScaleRef.current
    const cx = s.width / 2 + v.tx
    const cy = s.height / 2 + v.ty
    return {
      sx: cx + wx * bs * v.scale,
      sy: cy - wy * bs * v.scale,
    }
  }, [])

  // Fast canvas draw reading exclusively from refs (zero React re-renders during drag/pinch/wheel!)
  const drawNow = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const s = sizeRef.current
    const bs = baseScaleRef.current
    const v = viewRef.current
    const {
      photos: allPhotos,
      filteredIds: fIds,
      selectedIds: sIds,
      colorMode: cMode,
      overlayCount: ovCount,
      showSelectedOnlyOverlay: onlySel,
      highlightCluster: hiCluster,
    } = propsRef.current

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (canvas.width !== s.width * dpr || canvas.height !== s.height * dpr) {
      canvas.width = s.width * dpr
      canvas.height = s.height * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, s.width, s.height)

    // Subtle concentric guide rings
    const cx = s.width / 2 + v.tx
    const cy = s.height / 2 + v.ty
    ctx.strokeStyle = 'rgba(244, 239, 234, 0.035)'
    ctx.lineWidth = 1
    for (const r of [0.4, 0.8, 1.2]) {
      ctx.beginPath()
      ctx.arc(cx, cy, r * bs * v.scale, 0, Math.PI * 2)
      ctx.stroke()
    }

    // 1. Background dots for ALL photos
    const dotRBase = Math.max(2.6, Math.min(4.8, 2.3 + v.scale * 0.35))
    const dotRSel = Math.max(4.5, Math.min(7, 3.8 + v.scale * 0.45))

    for (let i = 0; i < allPhotos.length; i++) {
      const p = allPhotos[i]
      const sx = cx + p.x * bs * v.scale
      const sy = cy - p.y * bs * v.scale
      if (sx < -20 || sx > s.width + 20 || sy < -20 || sy > s.height + 20) continue

      const isMatch = fIds.has(p.id)
      const isSel = sIds.has(p.id)
      const inHighlight = hiCluster === null || p.fineCluster === hiCluster

      ctx.beginPath()
      ctx.arc(sx, sy, isSel ? dotRSel : dotRBase, 0, Math.PI * 2)

      if (!isMatch || !inHighlight) {
        ctx.globalAlpha = 0.09
      } else if (isSel) {
        ctx.globalAlpha = 0.95
      } else {
        ctx.globalAlpha = 0.62
      }
      ctx.fillStyle = getPhotoColor(p, cMode)
      ctx.fill()

      if (isSel && isMatch && inHighlight) {
        ctx.globalAlpha = 0.95
        ctx.strokeStyle = '#22c55e'
        ctx.lineWidth = 1.6
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1

    // 2. Compute non-overlapping thumbnail overlays inside current viewport
    const pool = sortedMatchingRef.current
    const zoomedIn = v.scale > 1.25
    const extraLimit = zoomedIn
      ? Math.min(350, Math.floor(Math.pow(v.scale - 1.15, 1.35) * 75))
      : 0
    const maxCandidates = onlySel
      ? zoomedIn
        ? 60 + extraLimit
        : pool.length
      : Math.min(pool.length, Math.max(ovCount, 60) + (zoomedIn ? Math.floor((v.scale - 1.15) * 110) : 0), 400)

    const thumbBase = Math.max(20, Math.min(47, 17 + v.scale * 4.7))
    const pad = Math.max(4, Math.min(8, 3.5 + v.scale * 0.4))
    const margin = 80
    const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
    const toDraw: Array<{ p: PhotoItem; sx: number; sy: number; w: number; h: number; isSel: boolean }> = []
    const cache = imgCacheRef.current
    let loadedCandidates = 0

    for (let i = 0; i < pool.length && toDraw.length < maxCandidates; i++) {
      const p = pool[i]
      const isSel = sIds.has(p.id)
      if (onlySel && !zoomedIn && !isSel && !p.selected) continue
      if (hiCluster !== null && p.fineCluster !== hiCluster) continue

      const sx = cx + p.x * bs * v.scale
      const sy = cy - p.y * bs * v.scale
      if (sx < -margin || sx > s.width + margin || sy < -margin || sy > s.height + margin) continue

      const aspect = Math.max(0.68, Math.min(1.5, p.aspect || 1.33))
      const base = isSel ? thumbBase * 1.06 : thumbBase * 0.9
      const w = aspect >= 1 ? base * aspect * 0.82 : base * 0.82
      const h = aspect >= 1 ? base * 0.82 : (base / aspect) * 0.82

      const box = { x1: sx - w / 2 - pad, y1: sy - h / 2 - pad, x2: sx + w / 2 + pad, y2: sy + h / 2 + pad }
      let collides = false
      for (let j = 0; j < placedBoxes.length; j++) {
        const b = placedBoxes[j]
        if (!(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)) {
          collides = true
          break
        }
      }
      if (collides) continue

      // Lazy load with bounded LRU cache (only fetch thumbnails that actually fit on screen!)
      let img = cache.get(p.id)
      if (!img) {
        if (cache.size >= MAX_CACHED_IMAGES) {
          const oldestKey = cache.keys().next().value
          if (oldestKey) cache.delete(oldestKey)
        }
        img = new Image()
        img.decoding = 'async'
        img.onload = () => {
          scheduleDraw()
        }
        img.src = p.thumb
        cache.set(p.id, img)
      } else {
        // Touch LRU entry
        cache.delete(p.id)
        cache.set(p.id, img)
      }

      placedBoxes.push(box)
      if (img.complete && img.naturalWidth > 0) {
        loadedCandidates++
        toDraw.push({ p, sx, sy, w, h, isSel })
      }
    }

    hitBoxesRef.current = toDraw
    drawnCountRef.current = loadedCandidates

    // Draw non-selected first, selected last (no expensive per-frame shadowBlur!)
    const hoveredId = hoveredIdRef.current
    const ordered = toDraw.sort((a, b) => Number(a.isSel) - Number(b.isSel))
    for (let i = 0; i < ordered.length; i++) {
      const item = ordered[i]
      const { p, sx, sy, w, h, isSel } = item
      const img = cache.get(p.id)
      if (!img) continue
      const isHover = hoveredId === p.id
      const drawW = isHover ? w * 1.16 : w
      const drawH = isHover ? h * 1.16 : h
      const x = sx - drawW / 2
      const y = sy - drawH / 2
      const r = 5

      // Cheap subtle drop-shadow rectangle (10x faster than canvas shadowBlur on mobile)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
      ctx.beginPath()
      ctx.roundRect(x + 1, y + 2, drawW, drawH, r)
      ctx.fill()

      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x, y, drawW, drawH, r)
      ctx.clip()
      ctx.drawImage(img, x, y, drawW, drawH)
      ctx.restore()

      ctx.beginPath()
      ctx.roundRect(x, y, drawW, drawH, r)
      ctx.lineWidth = isHover ? 3 : isSel ? 2.5 : 1.1
      ctx.strokeStyle = isHover ? (isSel ? '#4ade80' : '#f4efea') : isSel ? '#22c55e' : 'rgba(244, 239, 234, 0.35)'
      ctx.stroke()

      if (isSel) {
        const badgeR = Math.max(3.8, Math.min(5.8, drawW * 0.17))
        const bx = x + drawW - badgeR * 0.3
        const by = y + badgeR * 0.3
        ctx.beginPath()
        ctx.arc(bx, by, badgeR, 0, Math.PI * 2)
        ctx.fillStyle = '#22c55e'
        ctx.fill()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#0e0d0c'
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(bx - badgeR * 0.42, by + badgeR * 0.02)
        ctx.lineTo(bx - badgeR * 0.1, by + badgeR * 0.34)
        ctx.lineTo(bx + badgeR * 0.44, by - badgeR * 0.32)
        ctx.strokeStyle = '#062611'
        ctx.lineWidth = 1.2
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.stroke()
      }
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      drawNow()
    })
  }, [drawNow])

  // Throttled sync from ref -> React state so the zoom slider & badge stay updated without 60fps re-renders
  const applyView = useCallback(
    (next: ViewState, immediate = false) => {
      viewRef.current = next
      scheduleDraw()
      if (immediate) {
        if (viewSyncTimerRef.current !== null) {
          window.clearTimeout(viewSyncTimerRef.current)
          viewSyncTimerRef.current = null
        }
        setView(next)
        return
      }
      if (viewSyncTimerRef.current === null) {
        viewSyncTimerRef.current = window.setTimeout(() => {
          viewSyncTimerRef.current = null
          setView(viewRef.current)
        }, 90)
      }
    },
    [scheduleDraw],
  )

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      if (viewSyncTimerRef.current !== null) window.clearTimeout(viewSyncTimerRef.current)
    }
  }, [])

  // Redraw whenever props or size change
  useEffect(() => {
    scheduleDraw()
  }, [photos, filteredIds, selectedIds, colorMode, overlayCount, showSelectedOnlyOverlay, highlightCluster, size, scheduleDraw])

  // Center on a specific photo when requested ("Ubicar en mapa")
  useEffect(() => {
    if (!focusPhotoId) return
    const p = photos.find((x) => x.id === focusPhotoId)
    if (!p) {
      onClearFocus()
      return
    }
    const targetScale = Math.max(viewRef.current.scale, 3.2)
    applyView(
      {
        scale: targetScale,
        tx: -p.x * baseScaleRef.current * targetScale,
        ty: p.y * baseScaleRef.current * targetScale,
      },
      true,
    )
    onClearFocus()
  }, [focusPhotoId, photos, onClearFocus, applyView])

  const findHit = useCallback(
    (mx: number, my: number): PhotoItem | null => {
      const boxes = hitBoxesRef.current
      for (let i = boxes.length - 1; i >= 0; i--) {
        const b = boxes[i]
        if (mx >= b.sx - b.w / 2 && mx <= b.sx + b.w / 2 && my >= b.sy - b.h / 2 && my <= b.sy + b.h / 2) {
          return b.p
        }
      }
      let best: PhotoItem | null = null
      let bestDist = 11
      const v = viewRef.current
      const { photos: allPhotos, filteredIds: fIds } = propsRef.current
      for (let i = 0; i < allPhotos.length; i++) {
        const p = allPhotos[i]
        if (!fIds.has(p.id)) continue
        const { sx, sy } = worldToScreen(p.x, p.y, v)
        const d = Math.hypot(mx - sx, my - sy)
        if (d < bestDist) {
          bestDist = d
          best = p
        }
      }
      return best
    },
    [worldToScreen],
  )

  // Non-passive wheel & touch listeners so mobile browsers never hijack gestures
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
      const prev = viewRef.current
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor))
      const ratio = nextScale / prev.scale
      const cx = sizeRef.current.width / 2
      const cy = sizeRef.current.height / 2
      applyView({
        scale: nextScale,
        tx: mx - cx - (mx - cx - prev.tx) * ratio,
        ty: my - cy - (my - cy - prev.ty) * ratio,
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
  }, [applyView])

  const handleDoubleClick = (e: React.MouseEvent) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const prev = viewRef.current
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * 1.8))
    const ratio = nextScale / prev.scale
    const cx = sizeRef.current.width / 2
    const cy = sizeRef.current.height / 2
    applyView(
      {
        scale: nextScale,
        tx: mx - cx - (mx - cx - prev.tx) * ratio,
        ty: my - cy - (my - cy - prev.ty) * ratio,
      },
      true,
    )
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore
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
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null
        setHovered(null)
      }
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
        const cx = sizeRef.current.width / 2
        const cy = sizeRef.current.height / 2
        applyView({
          scale: nextScale,
          tx: midX - cx - (p.mx - cx - p.tx) * ratio,
          ty: midY - cy - (p.my - cy - p.ty) * ratio,
        })
      }
      return
    }

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX
      const dy = e.clientY - dragRef.current.startY
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true
      }
      applyView({
        scale: viewRef.current.scale,
        tx: dragRef.current.startTx + dx,
        ty: dragRef.current.startTy + dy,
      })
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null
        setHovered(null)
      }
      return
    }

    if (e.pointerType !== 'mouse') return
    const hit = findHit(mx, my)
    const hitId = hit?.id ?? null
    if (hitId !== hoveredIdRef.current) {
      hoveredIdRef.current = hitId
      scheduleDraw()
      setHovered(hit ? { photo: hit, mx: e.clientX, my: e.clientY } : null)
    } else if (hit) {
      setHovered({ photo: hit, mx: e.clientX, my: e.clientY })
    }
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId)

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

    // Flush final view state after drag/pinch
    setView(viewRef.current)

    if (!moved && e.type !== 'pointercancel') {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top

      if (e.pointerType !== 'mouse') {
        const now = Date.now()
        const last = lastTapRef.current
        if (last && now - last.time < 280 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 36) {
          lastTapRef.current = null
          const prev = viewRef.current
          const nextScale = prev.scale > 2.2 ? 1 : Math.min(MAX_SCALE, prev.scale * 2)
          if (nextScale === 1) {
            applyView({ scale: 1, tx: 0, ty: 0 }, true)
          } else {
            const ratio = nextScale / prev.scale
            const cx = sizeRef.current.width / 2
            const cy = sizeRef.current.height / 2
            applyView(
              {
                scale: nextScale,
                tx: mx - cx - (mx - cx - prev.tx) * ratio,
                ty: my - cy - (my - cy - prev.ty) * ratio,
              },
              true,
            )
          }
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
    const prev = viewRef.current
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor))
    const ratio = nextScale / prev.scale
    applyView({ scale: nextScale, tx: prev.tx * ratio, ty: prev.ty * ratio }, true)
  }

  const setZoomAbsolute = (targetScale: number) => {
    const prev = viewRef.current
    const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetScale))
    const ratio = nextScale / prev.scale
    applyView({ scale: nextScale, tx: prev.tx * ratio, ty: prev.ty * ratio }, true)
  }

  const resetView = () => applyView({ scale: 1, tx: 0, ty: 0 }, true)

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
        if (hoveredIdRef.current !== null) {
          hoveredIdRef.current = null
          scheduleDraw()
          setHovered(null)
        }
      }}
    >
      <canvas ref={canvasRef} className="umap-canvas" />

      <div className="umap-floating-badge">
        <Sparkles size={13} color="#d9a76a" />
        <span>
          <strong>{filteredIds.size}</strong> fotos · <strong>{drawnCountRef.current}</strong> en mapa ·{' '}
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
          <img src={lastTouched.thumb} alt={lastTouched.name} decoding="async" />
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
          <img src={hovered.photo.thumb} alt={hovered.photo.name} decoding="async" />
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
