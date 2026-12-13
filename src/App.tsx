import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Download,
  ExternalLink,
  Film,
  Grid,
  Map as MapIcon,
  Menu,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react'
import { getCategoryColor, getClusterColor, getSeriesColor } from './colors'
import { HighlightReel } from './components/HighlightReel'
import { Lightbox } from './components/Lightbox'
import { MusicPlayer } from './components/MusicPlayer'
import { PhotoCard } from './components/PhotoCard'
import { UmapCanvas } from './components/UmapCanvas'
import type { ColorMode, DatasetPayload, PhotoItem, ViewMode } from './types'

const STORAGE_KEY = 'fotosMatri_selected_v6'
const TARGET_COUNT = 60

function formatShortDate(iso?: string | null): string | null {
  if (!iso) return null
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  if (!m) return null
  return `${m[3]}/${m[2]} ${m[4]}:${m[5]}`
}

function compareByDateAsc(a: PhotoItem, b: PhotoItem): number {
  if (a.capturedAt && b.capturedAt) {
    const cmp = a.capturedAt.localeCompare(b.capturedAt)
    if (cmp !== 0) return cmp
  } else if (a.capturedAt) {
    return -1
  } else if (b.capturedAt) {
    return 1
  }
  return a.name.localeCompare(b.name)
}

function downloadFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export default function App() {
  const [data, setData] = useState<DatasetPayload | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [viewMode, setViewMode] = useState<ViewMode>('reel')
  const [colorMode, setColorMode] = useState<ColorMode>('category')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [activeCategories, setActiveCategories] = useState<Set<string>>(new Set())
  const [activeSeries, setActiveSeries] = useState<Set<string>>(new Set())
  const [onlySelectedFilter, setOnlySelectedFilter] = useState(false)

  const [overlayCount, setOverlayCount] = useState(60)
  const [showSelectedOnlyOverlay, setShowSelectedOnlyOverlay] = useState(true)
  const [highlightCluster, setHighlightCluster] = useState<number | null>(null)
  const [focusPhotoId, setFocusPhotoId] = useState<string | null>(null)

  const [lightboxPhoto, setLightboxPhoto] = useState<PhotoItem | null>(null)
  const [allLimit, setAllLimit] = useState(60)

  // Load dataset (revalidate so updated UMAP coordinates appear immediately)
  useEffect(() => {
    fetch(`./data/photos.json?v=${Date.now()}`, { cache: 'no-cache' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.json() as Promise<DatasetPayload>
      })
      .then((payload) => {
        setData(payload)
        try {
          const saved = localStorage.getItem(STORAGE_KEY)
          if (saved) {
            const parsed = JSON.parse(saved) as string[]
            const validIds = new Set(payload.photos.map((p) => p.id))
            const restored = parsed.filter((id) => validIds.has(id))
            if (restored.length > 0) {
              setSelectedIds(new Set(restored))
              return
            }
          }
        } catch {
          // ignore corrupted storage
        }
        setSelectedIds(new Set(payload.photos.filter((p) => p.selected).map((p) => p.id)))
      })
      .catch((err) => setError(err.message))
  }, [])

  // Close sidebar automatically on small screens when switching to a narrower viewport
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)')
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setSidebarOpen(false)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Persist user selection
  useEffect(() => {
    if (!data) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...selectedIds]))
    } catch {
      // ignore quota errors
    }
  }, [selectedIds, data])

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const resetToAutoPicks = () => {
    if (!data) return
    setSelectedIds(new Set(data.photos.filter((p) => p.selected).map((p) => p.id)))
  }

  const toggleCategory = (cat: string) => {
    setActiveCategories((prev) => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }

  const toggleSeries = (s: string) => {
    setActiveSeries((prev) => {
      const next = new Set(prev)
      if (next.has(s)) next.delete(s)
      else next.add(s)
      return next
    })
  }

  // Decouple sorting/filtering from selectedIds so toggling a star in "Todas" never re-sorts all 865 photos
  const baseFilteredPhotos = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    return data.photos
      .filter((p) => {
        if (activeCategories.size > 0 && !activeCategories.has(p.category)) return false
        if (activeSeries.size > 0 && !activeSeries.has(p.series)) return false
        if (q && !p.name.toLowerCase().includes(q) && !p.category.toLowerCase().includes(q) && !p.series.toLowerCase().includes(q)) {
          return false
        }
        return true
      })
      .sort(compareByDateAsc)
  }, [data, search, activeCategories, activeSeries])

  const filteredPhotos = useMemo(() => {
    if (!onlySelectedFilter) return baseFilteredPhotos
    return baseFilteredPhotos.filter((p) => selectedIds.has(p.id))
  }, [baseFilteredPhotos, onlySelectedFilter, selectedIds])

  const filteredIds = useMemo(() => new Set(filteredPhotos.map((p) => p.id)), [filteredPhotos])

  const allSelectedPhotos = useMemo(() => {
    if (!data) return []
    return data.photos
      .filter((p) => selectedIds.has(p.id))
      .sort(compareByDateAsc)
  }, [data, selectedIds])

  const selectedPhotos = useMemo(() => {
    return allSelectedPhotos.filter((p) => filteredIds.has(p.id))
  }, [allSelectedPhotos, filteredIds])

  const clearFilters = () => {
    setSearch('')
    setActiveCategories(new Set())
    setActiveSeries(new Set())
    setOnlySelectedFilter(false)
    setHighlightCluster(null)
  }

  const exportSelection = (format: 'csv' | 'json') => {
    if (!data) return
    const list = data.photos
      .filter((p) => selectedIds.has(p.id))
      .sort((a, b) => (a.pickRank ?? 999) - (b.pickRank ?? 999) || b.score - a.score)
    if (format === 'json') {
      const payload = list.map((p) => ({
        id: p.id,
        name: p.name,
        series: p.series,
        category: p.category,
        score: p.score,
        faces: p.faces,
        driveUrl: p.driveUrl,
      }))
      downloadFile(JSON.stringify(payload, null, 2), 'boda_seleccion_60.json', 'application/json')
    } else {
      const header = 'name,series,category,score,sharpness,faces,driveUrl\n'
      const rows = list
        .map((p) => `"${p.name}","${p.series}","${p.category}",${p.score},${p.sharpness},${p.faces},"${p.driveUrl}"`)
        .join('\n')
      downloadFile(header + rows, 'boda_seleccion_60.csv', 'text/csv;charset=utf-8')
    }
  }

  // Lightbox navigation list depends on current view
  const navList = viewMode === 'selected' ? selectedPhotos : filteredPhotos
  const lightboxIndex = lightboxPhoto ? navList.findIndex((p) => p.id === lightboxPhoto.id) : -1

  if (error) {
    return (
      <div className="loading-screen">
        <p style={{ color: 'var(--danger)' }}>No se pudo cargar data/photos.json ({error})</p>
      </div>
    )
  }

  if (!data) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <span>Cargando mapa UMAP de fotografías...</span>
      </div>
    )
  }

  const clusterCounts = Array.from({ length: 8 }, (_, idx) => ({
    name: `Grupo ${idx + 1}`,
    idx,
    count: data.photos.filter((p) => p.cluster === idx).length,
  }))

  const activeFilterCount =
    activeCategories.size + activeSeries.size + (onlySelectedFilter ? 1 : 0) + (search.trim() ? 1 : 0) + (highlightCluster !== null ? 1 : 0)

  const pct = Math.min(100, Math.round((selectedIds.size / TARGET_COUNT) * 100))

  return (
    <div className="app">
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button
            className={`btn ${sidebarOpen ? 'btn-active' : ''}`}
            onClick={() => setSidebarOpen((v) => !v)}
            title="Mostrar/ocultar menú y filtros"
            aria-expanded={sidebarOpen}
          >
            <Menu size={15} />
            <span className="action-label">Menú</span>
            {activeFilterCount > 0 && <span className="tab-count">{activeFilterCount}</span>}
          </button>
          <div className="brand">
            <h1>{data.title}</h1>
            <span>
              19/09/2026 · {data.total} fotografías
            </span>
          </div>
        </div>

        <nav className="tabs">
          <button className={`tab-btn ${viewMode === 'reel' ? 'active' : ''}`} onClick={() => setViewMode('reel')}>
            <Film size={14} />
            Resumen
          </button>
          <button className={`tab-btn ${viewMode === 'umap' ? 'active' : ''}`} onClick={() => setViewMode('umap')}>
            <MapIcon size={14} />
            Mapa
          </button>
          <button className={`tab-btn ${viewMode === 'selected' ? 'active' : ''}`} onClick={() => setViewMode('selected')}>
            <Star size={14} />
            Selección
            <span className="tab-count">{selectedIds.size}</span>
          </button>
          <button className={`tab-btn ${viewMode === 'all' ? 'active' : ''}`} onClick={() => setViewMode('all')}>
            <Grid size={14} />
            Todas
            <span className="tab-count">{filteredPhotos.length}</span>
          </button>
        </nav>

        <div className="top-actions">
          <button className="btn btn-gold" onClick={() => exportSelection('csv')} title="Descargar CSV de fotos elegidas">
            <Download size={14} />
            <span className="action-label">Exportar CSV</span>
          </button>
          <a className="btn" href={data.folderUrl} target="_blank" rel="noreferrer" title="Abrir carpeta en Google Drive">
            <ExternalLink size={14} />
            <span className="action-label">Drive</span>
          </a>
        </div>
      </header>

      <div className="workspace">
        {sidebarOpen && (
          <div
            className="sidebar-backdrop"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}
        <aside className={`sidebar ${sidebarOpen ? '' : 'collapsed'}`}>
          <div className="sidebar-mobile-header">
            <span>Menú y filtros</span>
            <button className="icon-btn" onClick={() => setSidebarOpen(false)} title="Cerrar menú">
              <X size={16} />
            </button>
          </div>
          <div>
            <p className="section-label">Navegación</p>
            <div className="sidebar-nav">
              {([
                { id: 'reel', label: 'Resumen', icon: Film },
                { id: 'umap', label: 'Mapa', icon: MapIcon },
                { id: 'selected', label: 'Selección', icon: Star, count: selectedIds.size },
                { id: 'all', label: 'Todas', icon: Grid, count: filteredPhotos.length },
              ] as const).map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    className={`sidebar-nav-btn ${viewMode === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setViewMode(item.id)
                      if (window.matchMedia('(max-width: 900px)').matches) setSidebarOpen(false)
                    }}
                  >
                    <span className="sidebar-nav-left">
                      <Icon size={14} />
                      <span>{item.label}</span>
                    </span>
                    {'count' in item && <span className="legend-count">{item.count}</span>}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="stats-card">
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>Seleccionadas</span>
              <span style={{ fontSize: '0.92rem', fontWeight: 600 }}>
                <span style={{ color: '#22c55e' }}>{selectedIds.size}</span>
                <span style={{ fontSize: '0.72rem', color: 'var(--muted)', fontWeight: 400 }}>
                  {' '}
                  / base {TARGET_COUNT}
                </span>
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${pct}%`, background: '#22c55e' }} />
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn" style={{ flex: 1, fontSize: '0.72rem', padding: '5px 8px' }} onClick={() => exportSelection('json')}>
                JSON
              </button>
              <button className="btn" style={{ flex: 1, fontSize: '0.72rem', padding: '5px 8px' }} onClick={resetToAutoPicks} title="Volver a las 60 elegidas automáticamente">
                <RotateCcw size={12} />
                Auto 60
              </button>
            </div>
          </div>

          <div>
            <p className="section-label">Buscar</p>
            <div className="search-box">
              <Search size={14} />
              <input
                type="text"
                placeholder="Nombre, categoría o serie..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {viewMode === 'umap' && (
            <div>
              <p className="section-label">Fotos superpuestas en el mapa</p>
              <label className="toggle-row" style={{ marginBottom: 8 }}>
                <span>Solo elegidas al alejar (auto al hacer zoom)</span>
                <input
                  type="checkbox"
                  checked={showSelectedOnlyOverlay}
                  onChange={(e) => setShowSelectedOnlyOverlay(e.target.checked)}
                />
              </label>
              {!showSelectedOnlyOverlay && (
                <>
                  <div className="slider-row">
                    <span>Cantidad visible</span>
                    <strong>{overlayCount}</strong>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={180}
                    step={5}
                    value={overlayCount}
                    onChange={(e) => setOverlayCount(Number(e.target.value))}
                  />
                </>
              )}
            </div>
          )}

          {viewMode !== 'umap' && (
            <>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <p className="section-label" style={{ margin: 0 }}>Categorías (IA)</p>
                  {activeCategories.size > 0 && (
                    <button className="btn-ghost" style={{ fontSize: '0.68rem', cursor: 'pointer' }} onClick={() => setActiveCategories(new Set())}>
                      Limpiar
                    </button>
                  )}
                </div>
                <div className="chip-list">
                  {data.categories.map((cat) => {
                    const isActive = activeCategories.has(cat.name)
                    const dimmed = activeCategories.size > 0 && !isActive
                    return (
                      <button
                        key={cat.name}
                        className={`legend-item ${isActive ? 'active' : ''} ${dimmed ? 'dimmed' : ''}`}
                        onClick={() => toggleCategory(cat.name)}
                      >
                        <span className="legend-left">
                          <span className="dot" style={{ background: getCategoryColor(cat.name) }} />
                          <span className="legend-name">{cat.name}</span>
                        </span>
                        <span className="legend-count">{cat.count}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <p className="section-label" style={{ margin: 0 }}>Series / Cámaras</p>
                  {activeSeries.size > 0 && (
                    <button className="btn-ghost" style={{ fontSize: '0.68rem', cursor: 'pointer' }} onClick={() => setActiveSeries(new Set())}>
                      Limpiar
                    </button>
                  )}
                </div>
                <div className="chip-list">
                  {data.series.map((s) => {
                    const isActive = activeSeries.has(s.name)
                    const dimmed = activeSeries.size > 0 && !isActive
                    return (
                      <button
                        key={s.name}
                        className={`legend-item ${isActive ? 'active' : ''} ${dimmed ? 'dimmed' : ''}`}
                        onClick={() => toggleSeries(s.name)}
                      >
                        <span className="legend-left">
                          <span className="dot" style={{ background: getSeriesColor(s.name) }} />
                          <span className="legend-name">{s.name}</span>
                        </span>
                        <span className="legend-count">{s.count}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          )}

          <label className="toggle-row">
            <span>Filtrar solo elegidas</span>
            <input
              type="checkbox"
              checked={onlySelectedFilter}
              onChange={(e) => setOnlySelectedFilter(e.target.checked)}
            />
          </label>

          {activeFilterCount > 0 && (
            <button className="btn" onClick={clearFilters}>
              <X size={14} />
              Limpiar filtros ({activeFilterCount})
            </button>
          )}
        </aside>

        {viewMode === 'umap' && (
          <div className="umap-panel">
            <div className="umap-group-bar">
              <div className="segmented umap-color-segmented">
                <button className={colorMode === 'category' ? 'active' : ''} onClick={() => setColorMode('category')}>
                  Categoría
                </button>
                <button className={colorMode === 'series' ? 'active' : ''} onClick={() => setColorMode('series')}>
                  Serie
                </button>
                <button className={colorMode === 'cluster' ? 'active' : ''} onClick={() => setColorMode('cluster')}>
                  Grupo
                </button>
              </div>
              <div className="umap-group-chips">
                {colorMode === 'category' &&
                  data.categories.map((cat) => {
                    const isActive = activeCategories.has(cat.name)
                    const dimmed = activeCategories.size > 0 && !isActive
                    return (
                      <button
                        key={cat.name}
                        className={`umap-group-chip ${isActive ? 'active' : ''} ${dimmed ? 'dimmed' : ''}`}
                        onClick={() => toggleCategory(cat.name)}
                      >
                        <span className="dot" style={{ background: getCategoryColor(cat.name) }} />
                        <span>{cat.name}</span>
                        <span className="umap-group-chip-count">{cat.count}</span>
                      </button>
                    )
                  })}
                {colorMode === 'series' &&
                  data.series.map((s) => {
                    const isActive = activeSeries.has(s.name)
                    const dimmed = activeSeries.size > 0 && !isActive
                    return (
                      <button
                        key={s.name}
                        className={`umap-group-chip ${isActive ? 'active' : ''} ${dimmed ? 'dimmed' : ''}`}
                        onClick={() => toggleSeries(s.name)}
                      >
                        <span className="dot" style={{ background: getSeriesColor(s.name) }} />
                        <span>{s.name}</span>
                        <span className="umap-group-chip-count">{s.count}</span>
                      </button>
                    )
                  })}
                {colorMode === 'cluster' &&
                  clusterCounts.map((c) => (
                    <div key={c.idx} className="umap-group-chip static">
                      <span className="dot" style={{ background: getClusterColor(c.idx) }} />
                      <span>{c.name}</span>
                      <span className="umap-group-chip-count">{c.count}</span>
                    </div>
                  ))}
              </div>
            </div>
            <UmapCanvas
              photos={data.photos}
              filteredIds={filteredIds}
              selectedIds={selectedIds}
              colorMode={colorMode}
              overlayCount={overlayCount}
              showSelectedOnlyOverlay={showSelectedOnlyOverlay}
              highlightCluster={highlightCluster}
              focusPhotoId={focusPhotoId}
              onClearFocus={() => setFocusPhotoId(null)}
              onResetGrouping={() => {
                clearFilters()
                resetToAutoPicks()
                setColorMode('category')
                setShowSelectedOnlyOverlay(true)
                setOverlayCount(TARGET_COUNT)
              }}
              onToggleSelect={toggleSelect}
              onSelectPhoto={setLightboxPhoto}
            />
          </div>
        )}

        {viewMode === 'reel' && (
          <HighlightReel
            photos={allSelectedPhotos}
            onInspect={setLightboxPhoto}
          />
        )}

        {viewMode === 'selected' && (
          <div className="grid-scroll">
            <div className="grid-header">
              <div>
                <h2>Selección curada ({selectedPhotos.length})</h2>
                <p>
                  Propuesta inicial de {TARGET_COUNT} fotos balanceando diversidad visual (clusters CLIP), nitidez y rostros.
                  Tus cambios se guardan en el navegador.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn" onClick={() => exportSelection('json')}>
                  <Download size={14} /> Exportar JSON
                </button>
                <button className="btn btn-gold" onClick={() => exportSelection('csv')}>
                  <Download size={14} /> Exportar CSV
                </button>
              </div>
            </div>

            {selectedPhotos.length === 0 ? (
              <p style={{ color: 'var(--muted)' }}>No hay fotos seleccionadas con los filtros actuales.</p>
            ) : (
              <div className="photo-grid">
                {selectedPhotos.map((p, i) => (
                  <PhotoCard
                    key={p.id}
                    photo={p}
                    isSelected={true}
                    badge={`#${i + 1}`}
                    metaRight={formatShortDate(p.capturedAt) ?? `${Math.round(p.score * 100)} pts`}
                    onOpen={setLightboxPhoto}
                    onToggleSelect={toggleSelect}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {viewMode === 'all' && (
          <div className="grid-scroll">
            <div className="grid-header">
              <div>
                <h2>Todas las fotografías ({filteredPhotos.length})</h2>
                <p>Haz clic en la estrella de cualquier foto para incluirla o quitarla de tu selección de {TARGET_COUNT}.</p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.78rem', color: 'var(--muted)' }}>
                <Sparkles size={14} color="#d9a76a" />
                Ordenadas por fecha y hora
              </div>
            </div>

            <div className="photo-grid">
              {filteredPhotos.slice(0, allLimit).map((p) => {
                const isSel = selectedIds.has(p.id)
                return (
                  <PhotoCard
                    key={p.id}
                    photo={p}
                    isSelected={isSel}
                    badge={p.pickRank && isSel ? `Auto #${p.pickRank}` : null}
                    metaRight={formatShortDate(p.capturedAt) ?? p.series}
                    onOpen={setLightboxPhoto}
                    onToggleSelect={toggleSelect}
                  />
                )
              })}
            </div>

            {filteredPhotos.length > allLimit && (
              <div className="load-more-wrap">
                <button className="btn" onClick={() => setAllLimit((n) => n + 60)}>
                  Mostrar más ({filteredPhotos.length - allLimit} restantes)
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {lightboxPhoto && (
        <Lightbox
          photo={lightboxPhoto}
          isSelected={selectedIds.has(lightboxPhoto.id)}
          hasPrev={lightboxIndex > 0}
          hasNext={lightboxIndex >= 0 && lightboxIndex < navList.length - 1}
          onClose={() => setLightboxPhoto(null)}
          onPrev={() => setLightboxPhoto(navList[lightboxIndex - 1])}
          onNext={() => setLightboxPhoto(navList[lightboxIndex + 1])}
          onToggleSelect={toggleSelect}
          onLocateInMap={(p) => {
            setViewMode('umap')
            setFocusPhotoId(p.id)
          }}
          onHighlightCluster={(c) => {
            setHighlightCluster(c)
            setViewMode('umap')
          }}
        />
      )}
      <MusicPlayer />
    </div>
  )
}
