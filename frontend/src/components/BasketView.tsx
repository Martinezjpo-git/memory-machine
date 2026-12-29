import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  GripVertical,
  Heart,
  Move,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { AppConfig, BatchState, PhotoItem, PhotoStatus } from '../types'

interface BasketViewProps {
  config: AppConfig
  state: BatchState
  activeTab: 'print' | 'maybe' | 'favorites'
  groupBy: 'sequence' | 'moments'
  savedQueries: string[]
  onTabChange: (tab: 'print' | 'maybe' | 'favorites') => void
  onGroupByChange: (mode: 'sequence' | 'moments') => void
  onSaveQuickQuery: (q: string) => void
  onDeleteQuickQuery: (q: string) => void
  onUpdatePhoto: (
    photoId: string,
    updates: {
      caption?: string
      crop_x?: number
      crop_y?: number
      crop_zoom?: number
      preset_override?: string
      is_favorite?: boolean
      status?: PhotoStatus
    },
  ) => Promise<void>
  onReorderBasket: (photoIds: string[]) => Promise<void>
  onJumpToMomentInTriage: (monthKey: string) => void
  onGoToExport: () => void
}

interface CropCardProps {
  photo: PhotoItem
  seqNumber: number | null
  momentTitle: string
  batchPresetLabel: string
  config: AppConfig
  draggableEnabled: boolean
  onDragStart?: () => void
  onDragOver?: (e: React.DragEvent) => void
  onDrop?: () => void
  onMoveStep?: (delta: -1 | 1) => void
  onUpdatePhoto: BasketViewProps['onUpdatePhoto']
}

function InteractiveCropCard({
  photo,
  seqNumber,
  momentTitle,
  batchPresetLabel,
  config,
  draggableEnabled,
  onDragStart,
  onDragOver,
  onDrop,
  onMoveStep,
  onUpdatePhoto,
}: CropCardProps) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [draggingCrop, setDraggingCrop] = useState(false)
  const [localCenter, setLocalCenter] = useState<{ x: number; y: number } | null>(null)
  const [captionVal, setCaptionVal] = useState(photo.caption)
  const dragOriginRef = useRef({ clientX: 0, clientY: 0, startX: photo.crop_x, startY: photo.crop_y })

  const norm = photo.crop_metrics.crop_norm
  const canPanX = norm.w < 0.995
  const canPanY = norm.h < 0.995
  const canPan = canPanX || canPanY

  // Compute live crop rectangle while user drags crop center
  const displayNorm = useMemo(() => {
    if (!localCenter) return norm
    const halfW = norm.w / 2
    const halfH = norm.h / 2
    const cx = Math.max(halfW, Math.min(1 - halfW, localCenter.x))
    const cy = Math.max(halfH, Math.min(1 - halfH, localCenter.y))
    return {
      ...norm,
      x: Math.max(0, cx - halfW),
      y: Math.max(0, cy - halfH),
    }
  }, [localCenter, norm])

  const onCropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canPan) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDraggingCrop(true)
    const cx = localCenter?.x ?? norm.center_x
    const cy = localCenter?.y ?? norm.center_y
    dragOriginRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startX: cx,
      startY: cy,
    }
    setLocalCenter({ x: cx, y: cy })
  }

  const onCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingCrop || !boxRef.current) return
    const rect = boxRef.current.getBoundingClientRect()
    if (rect.width < 10 || rect.height < 10) return
    const dxNorm = (e.clientX - dragOriginRef.current.clientX) / rect.width
    const dyNorm = (e.clientY - dragOriginRef.current.clientY) / rect.height
    const halfW = norm.w / 2
    const halfH = norm.h / 2
    setLocalCenter({
      x: Math.max(halfW, Math.min(1 - halfW, dragOriginRef.current.startX + dxNorm)),
      y: Math.max(halfH, Math.min(1 - halfH, dragOriginRef.current.startY + dyNorm)),
    })
  }

  const onCropPointerUp = async () => {
    if (!draggingCrop) return
    setDraggingCrop(false)
    if (localCenter) {
      const target = localCenter
      setLocalCenter(null)
      await onUpdatePhoto(photo.id, {
        crop_x: Number(target.x.toFixed(4)),
        crop_y: Number(target.y.toFixed(4)),
      })
    }
  }

  return (
    <article
      draggable={draggableEnabled && !draggingCrop}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className="photo-mat rounded-2xl p-3.5 flex flex-col justify-between gap-3 transition-shadow"
      style={{ backgroundColor: 'var(--bg-surface)' }}
    >
      {/* Card Header: Sequence + Drag Handle + Aspect Override */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          {draggableEnabled && (
            <span
              title="Drag card to reorder album sequence"
              className="cursor-grab active:cursor-grabbing"
              style={{ color: 'var(--ink-muted)' }}
            >
              <GripVertical className="h-4 w-4" />
            </span>
          )}
          {seqNumber !== null && (
            <span
              className="font-tech rounded px-2 py-0.5 text-[11px] font-semibold shrink-0"
              style={{
                backgroundColor: 'var(--accent-terra-soft)',
                color: 'var(--accent-terra)',
              }}
            >
              #{String(seqNumber).padStart(3, '0')}
            </span>
          )}
          <span className="truncate font-medium" title={momentTitle}>
            {momentTitle}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <label htmlFor={`override-${photo.id}`} className="sr-only">
            Print aspect ratio override
          </label>
          <select
            id={`override-${photo.id}`}
            value={photo.preset_override ?? ''}
            onChange={(e) => void onUpdatePhoto(photo.id, { preset_override: e.target.value })}
            className="rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-mat)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--ink-primary)',
            }}
          >
            <option value="">Batch ({batchPresetLabel})</option>
            {config.print_presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="original">Uncropped</option>
          </select>

          <button
            type="button"
            onClick={() => void onUpdatePhoto(photo.id, { is_favorite: !photo.is_favorite })}
            aria-label="Toggle favorite"
            className="rounded p-1 cursor-pointer"
            style={{ color: photo.is_favorite ? 'var(--accent-terra)' : 'var(--ink-muted)' }}
          >
            <Heart className="h-3.5 w-3.5" fill={photo.is_favorite ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>

      {/* Visual Crop-Frame Stage (drag to reposition crop center!) */}
      <div
        className="relative flex items-center justify-center rounded-xl overflow-hidden py-2 px-2 select-none"
        style={{ backgroundColor: 'var(--bg-mat)', minHeight: '210px' }}
      >
        <div
          ref={boxRef}
          onPointerDown={onCropPointerDown}
          onPointerMove={onCropPointerMove}
          onPointerUp={() => void onCropPointerUp()}
          onPointerCancel={() => void onCropPointerUp()}
          title={canPan ? 'Drag crop frame to reposition what gets printed' : 'Exact aspect match — no trim needed'}
          className={`relative inline-block overflow-hidden ${
            canPan ? 'cursor-move' : 'cursor-default'
          }`}
          style={{ maxHeight: '210px', maxWidth: '100%' }}
        >
          <img
            src={photo.thumb_url}
            alt={photo.display_filename}
            loading="lazy"
            draggable={false}
            className="max-h-[210px] w-auto max-w-full block object-contain"
          />

          {/* Shaded trim margins + bright kept crop window */}
          <div
            className="absolute pointer-events-none"
            style={{
              left: `${displayNorm.x * 100}%`,
              top: `${displayNorm.y * 100}%`,
              width: `${displayNorm.w * 100}%`,
              height: `${displayNorm.h * 100}%`,
              boxShadow: '0 0 0 9999px rgba(14, 13, 12, 0.52)',
              border: '1.5px solid rgba(255, 255, 255, 0.92)',
            }}
          >
            {/* Rule of thirds hairlines while adjusting crop */}
            {draggingCrop && (
              <>
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/45" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/45" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/45" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/45" />
              </>
            )}
          </div>
        </div>

        {canPan && (
          <div className="absolute bottom-2 left-2 flex items-center gap-1 pointer-events-none">
            <span className="inline-flex items-center gap-1 rounded bg-black/65 px-2 py-0.5 text-[10px] text-white">
              <Move className="h-2.5 w-2.5" />
              Drag crop
            </span>
          </div>
        )}

        {(Math.abs(photo.crop_x - 0.5) > 0.02 || Math.abs(photo.crop_y - 0.5) > 0.02) && (
          <button
            type="button"
            onClick={() => void onUpdatePhoto(photo.id, { crop_x: 0.5, crop_y: 0.5 })}
            title="Re-center crop"
            className="absolute bottom-2 right-2 rounded bg-black/65 p-1 text-white cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Gentle Badges & DPI Spec */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <span className="font-tech" style={{ color: 'var(--ink-secondary)' }}>
          {photo.crop_metrics.preset_label} · {photo.crop_metrics.effective_dpi} DPI
        </span>

        <div className="flex flex-wrap gap-1">
          {photo.badges.map((b) => (
            <span
              key={b.kind}
              title={b.detail}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor:
                  b.severity === 'warn' ? 'var(--accent-warn-soft)' : 'var(--accent-maybe-soft)',
                color: b.severity === 'warn' ? 'var(--accent-warn)' : 'var(--accent-maybe)',
              }}
            >
              <AlertTriangle className="h-2.5 w-2.5" />
              {b.label}
            </span>
          ))}
        </div>
      </div>

      {/* Inline Memory Note / Caption */}
      <input
        type="text"
        value={captionVal}
        onChange={(e) => setCaptionVal(e.target.value)}
        onBlur={() => {
          if (captionVal !== photo.caption) {
            void onUpdatePhoto(photo.id, { caption: captionVal })
          }
        }}
        placeholder="Caption / print-back memory note…"
        className="w-full rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          border: '1px solid var(--border-hairline)',
          color: 'var(--ink-primary)',
        }}
      />

      {/* Footer Actions: Reorder Arrows & Swap Print <-> Maybe */}
      <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
        <div className="flex items-center gap-1">
          {draggableEnabled && onMoveStep && (
            <>
              <button
                type="button"
                onClick={() => onMoveStep(-1)}
                title="Move earlier in sequence"
                aria-label="Move earlier in sequence"
                className="rounded p-1 cursor-pointer"
                style={{ backgroundColor: 'var(--bg-mat)', color: 'var(--ink-secondary)' }}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onMoveStep(1)}
                title="Move later in sequence"
                aria-label="Move later in sequence"
                className="rounded p-1 cursor-pointer"
                style={{ backgroundColor: 'var(--bg-mat)', color: 'var(--ink-secondary)' }}
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <span className="font-tech text-[10px] truncate ml-1" style={{ color: 'var(--ink-muted)' }}>
            {photo.captured_at.slice(0, 10)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {photo.status === 'print' ? (
            <button
              type="button"
              onClick={() => void onUpdatePhoto(photo.id, { status: 'maybe' })}
              className="rounded-lg px-2.5 py-1 text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-maybe-soft)',
                color: 'var(--accent-maybe)',
              }}
            >
              Move to Maybe
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void onUpdatePhoto(photo.id, { status: 'print' })}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-print)',
                color: '#ffffff',
              }}
            >
              <Check className="h-3 w-3" />
              Add to Print
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export function BasketView({
  config,
  state,
  activeTab,
  groupBy,
  savedQueries,
  onTabChange,
  onGroupByChange,
  onSaveQuickQuery,
  onDeleteQuickQuery,
  onUpdatePhoto,
  onReorderBasket,
  onJumpToMomentInTriage,
  onGoToExport,
}: BasketViewProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [draggedId, setDraggedId] = useState<string | null>(null)

  const momentsById = useMemo(
    () => Object.fromEntries(state.moments.map((m) => [m.id, m])),
    [state.moments],
  )
  const photosById = useMemo(
    () => Object.fromEntries(state.photos.map((p) => [p.id, p])),
    [state.photos],
  )
  const batchPresetLabel =
    config.print_presets.find((p) => p.id === state.batch.preset_id)?.label ?? state.batch.preset_id

  const printBasketPhotos = useMemo(
    () => state.basket_order.map((id) => photosById[id]).filter((p): p is PhotoItem => Boolean(p)),
    [state.basket_order, photosById],
  )

  const visiblePhotos = useMemo(() => {
    let base: PhotoItem[]
    if (activeTab === 'print') {
      base = printBasketPhotos
    } else if (activeTab === 'maybe') {
      base = state.photos.filter((p) => p.status === 'maybe')
    } else {
      base = state.photos.filter((p) => p.is_favorite)
    }
    const q = searchQuery.trim().toLowerCase()
    if (!q) return base
    return base.filter((p) => {
      const m = momentsById[p.moment_id]
      const hay = [
        p.display_filename,
        p.caption,
        p.captured_at,
        m?.title ?? '',
        p.camera_summary ?? '',
        ...p.badges.map((b) => b.label),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [activeTab, printBasketPhotos, state.photos, searchQuery, momentsById])

  const handleDropOn = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) return
    const currentIds = [...state.basket_order]
    const fromIdx = currentIds.indexOf(draggedId)
    const toIdx = currentIds.indexOf(targetId)
    if (fromIdx < 0 || toIdx < 0) return
    currentIds.splice(fromIdx, 1)
    currentIds.splice(toIdx, 0, draggedId)
    setDraggedId(null)
    await onReorderBasket(currentIds)
  }

  const handleMoveStep = async (photoId: string, delta: -1 | 1) => {
    const currentIds = [...state.basket_order]
    const idx = currentIds.indexOf(photoId)
    const nextIdx = idx + delta
    if (idx < 0 || nextIdx < 0 || nextIdx >= currentIds.length) return
    const [moved] = currentIds.splice(idx, 1)
    currentIds.splice(nextIdx, 0, moved)
    await onReorderBasket(currentIds)
  }

  const overTarget =
    state.batch.target_count !== null && state.stats.print_count > state.batch.target_count
      ? state.stats.print_count - state.batch.target_count
      : 0

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-6 space-y-6">
      {/* Header & Target Check */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl font-normal">Print Basket & Crop Check</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ink-secondary)' }}>
            Drag inside any photo to fine-tune the {batchPresetLabel} crop, drag cards to set your album sequence, or
            swap picks with your Maybe shortlist.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {overTarget > 0 && (
            <span
              className="rounded-full px-3 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--accent-maybe-soft)',
                color: 'var(--accent-maybe)',
              }}
            >
              {overTarget} over your target of {state.batch.target_count} — trim weaker picks if desired
            </span>
          )}
          <button
            id="basket-to-export-btn"
            type="button"
            disabled={state.stats.print_count === 0}
            onClick={onGoToExport}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-terra)', color: '#ffffff' }}
          >
            Prepare Export ({state.stats.print_count})
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* "Story Gap" Timeline Bar: shows months/trips covered vs. skipped */}
      {state.story_timeline.length > 0 && (
        <section
          aria-label="Story coverage timeline"
          className="rounded-2xl p-4"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <div className="flex items-center justify-between text-xs mb-2.5">
            <span className="font-semibold" style={{ color: 'var(--ink-secondary)' }}>
              Story Gap Check
            </span>
            <span style={{ color: 'var(--ink-muted)' }}>
              Click any month to jump back to those Moments in Triage
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
            {state.story_timeline.map((m) => {
              const covered = m.print_count > 0
              return (
                <button
                  key={m.month_key}
                  type="button"
                  onClick={() => onJumpToMomentInTriage(m.month_key)}
                  className="rounded-xl p-2.5 text-left transition-opacity hover:opacity-90 cursor-pointer"
                  style={{
                    backgroundColor: covered ? 'var(--accent-print-soft)' : 'var(--bg-mat)',
                    border: covered
                      ? '1px solid var(--accent-print)'
                      : '1px dashed var(--border-strong)',
                  }}
                >
                  <div className="text-xs font-semibold">{m.label}</div>
                  <div
                    className="font-tech text-[11px] mt-0.5"
                    style={{ color: covered ? 'var(--accent-print)' : 'var(--ink-muted)' }}
                  >
                    {covered
                      ? `${m.print_count} print${m.print_count === 1 ? '' : 's'} chosen`
                      : `0 of ${m.total_photos} chosen`}
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Filter Tabs, Grouping Mode, and Saved Search Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            id="basket-tab-print"
            type="button"
            onClick={() => onTabChange('print')}
            className="rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: activeTab === 'print' ? 'var(--accent-terra)' : 'var(--bg-surface)',
              color: activeTab === 'print' ? '#fff' : 'var(--ink-primary)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            Print Basket ({state.stats.print_count})
          </button>

          <button
            id="basket-tab-maybe"
            type="button"
            onClick={() => onTabChange('maybe')}
            className="rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: activeTab === 'maybe' ? 'var(--accent-maybe)' : 'var(--bg-surface)',
              color: activeTab === 'maybe' ? '#fff' : 'var(--ink-primary)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            Maybe Shortlist ({state.stats.maybe_count})
          </button>

          <button
            id="basket-tab-favorites"
            type="button"
            onClick={() => onTabChange('favorites')}
            className="inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor:
                activeTab === 'favorites' ? 'var(--accent-terra-soft)' : 'var(--bg-surface)',
              color: activeTab === 'favorites' ? 'var(--accent-terra)' : 'var(--ink-primary)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <Heart className="h-3 w-3" />
            Favorites ({state.stats.favorite_count})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Search + Save Search Chip */}
          <div
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <Search className="h-3.5 w-3.5" style={{ color: 'var(--ink-muted)' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search captions, dates…"
              className="bg-transparent text-xs focus:outline-none w-40"
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} className="cursor-pointer">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {searchQuery.trim() && !savedQueries.includes(searchQuery.trim()) && (
            <button
              type="button"
              onClick={() => onSaveQuickQuery(searchQuery.trim())}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-terra-soft)',
                color: 'var(--accent-terra)',
              }}
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Save
            </button>
          )}

          {activeTab === 'print' && (
            <div
              className="inline-flex rounded-lg p-0.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-mat)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <button
                type="button"
                onClick={() => onGroupByChange('sequence')}
                className="rounded-md px-2.5 py-1 font-medium cursor-pointer"
                style={{
                  backgroundColor: groupBy === 'sequence' ? 'var(--bg-surface)' : 'transparent',
                }}
              >
                Album Sequence
              </button>
              <button
                type="button"
                onClick={() => onGroupByChange('moments')}
                className="rounded-md px-2.5 py-1 font-medium cursor-pointer"
                style={{
                  backgroundColor: groupBy === 'moments' ? 'var(--bg-surface)' : 'transparent',
                }}
              >
                By Moment
              </button>
            </div>
          )}
        </div>
      </div>

      {savedQueries.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {savedQueries.map((q) => (
            <span
              key={q}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px]"
              style={{
                backgroundColor: searchQuery === q ? 'var(--accent-terra-soft)' : 'var(--bg-mat)',
                color: searchQuery === q ? 'var(--accent-terra)' : 'var(--ink-secondary)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <button
                type="button"
                onClick={() => setSearchQuery(searchQuery === q ? '' : q)}
                className="cursor-pointer"
              >
                {q}
              </button>
              <button type="button" onClick={() => onDeleteQuickQuery(q)} className="cursor-pointer">
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Grid Content */}
      {visiblePhotos.length === 0 ? (
        <div
          className="photo-mat rounded-2xl p-12 text-center space-y-2"
          style={{ backgroundColor: 'var(--bg-surface)' }}
        >
          <Sparkles className="h-6 w-6 mx-auto" style={{ color: 'var(--ink-muted)' }} />
          <h2 className="font-editorial text-xl">
            {activeTab === 'print'
              ? 'Your Print Basket is currently empty.'
              : activeTab === 'maybe'
                ? 'No photos in your Maybe shortlist.'
                : 'No starred favorites yet.'}
          </h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Press P (or swipe right) in Triage to add frames to your Print Basket.
          </p>
        </div>
      ) : activeTab === 'print' && groupBy === 'moments' ? (
        <div className="space-y-8">
          {state.moments.map((moment) => {
            const mPhotos = visiblePhotos.filter((p) => p.moment_id === moment.id)
            if (mPhotos.length === 0) return null
            return (
              <section key={moment.id} className="space-y-3">
                <div className="border-b pb-1.5" style={{ borderColor: 'var(--border-hairline)' }}>
                  <h2 className="font-editorial text-xl">{moment.title}</h2>
                  <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                    {moment.subtitle} · {mPhotos.length} selected
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {mPhotos.map((photo) => {
                    const seqIdx = state.basket_order.indexOf(photo.id)
                    return (
                      <InteractiveCropCard
                        key={photo.id}
                        photo={photo}
                        seqNumber={seqIdx >= 0 ? seqIdx + 1 : null}
                        momentTitle={moment.title}
                        batchPresetLabel={batchPresetLabel}
                        config={config}
                        draggableEnabled={false}
                        onUpdatePhoto={onUpdatePhoto}
                      />
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visiblePhotos.map((photo) => {
            const seqIdx = state.basket_order.indexOf(photo.id)
            const canReorder = activeTab === 'print' && !searchQuery.trim()
            return (
              <InteractiveCropCard
                key={photo.id}
                photo={photo}
                seqNumber={seqIdx >= 0 ? seqIdx + 1 : null}
                momentTitle={momentsById[photo.moment_id]?.title ?? photo.folder_name}
                batchPresetLabel={batchPresetLabel}
                config={config}
                draggableEnabled={canReorder}
                onDragStart={() => setDraggedId(photo.id)}
                onDragOver={(e) => {
                  if (canReorder) e.preventDefault()
                }}
                onDrop={() => {
                  if (canReorder) void handleDropOn(photo.id)
                }}
                onMoveStep={canReorder ? (d) => void handleMoveStep(photo.id, d) : undefined}
                onUpdatePhoto={onUpdatePhoto}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
