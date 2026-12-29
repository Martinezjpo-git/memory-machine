import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  Heart,
  HelpCircle,
  Layers,
  Maximize2,
  Minimize2,
  Search,
  Undo2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BatchState, PhotoItem, PhotoStatus } from '../types'
import { CompareDialog } from './CompareDialog'

interface TriageViewProps {
  state: BatchState
  savedQueries: string[]
  showCropGuideInitial: boolean
  onSaveQuickQuery: (q: string) => void
  onDeleteQuickQuery: (q: string) => void
  onToggleCropGuidePersist: (val: boolean) => void
  onDecide: (photoId: string, status: PhotoStatus, nextCursorId: string | null) => Promise<void>
  onUndo: () => Promise<void>
  onCursorChange: (photoId: string) => void
  onUpdatePhoto: (
    photoId: string,
    updates: { caption?: string; is_favorite?: boolean; status?: PhotoStatus },
  ) => Promise<void>
  onPromoteStackFrame: (photoId: string, alsoAddToPrint: boolean) => Promise<void>
  onGoToBasket: () => void
}

export function TriageView({
  state,
  savedQueries,
  showCropGuideInitial,
  onSaveQuickQuery,
  onDeleteQuickQuery,
  onToggleCropGuidePersist,
  onDecide,
  onUndo,
  onCursorChange,
  onUpdatePhoto,
  onPromoteStackFrame,
  onGoToBasket,
}: TriageViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [compareOpen, setCompareOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showCropGuide, setShowCropGuide] = useState(showCropGuideInitial)
  const [filterQuery, setFilterQuery] = useState('')
  const [onlyUnreviewed, setOnlyUnreviewed] = useState(false)
  const [captionDraft, setCaptionDraft] = useState('')
  const [swipeOffset, setSwipeOffset] = useState({ x: 0, y: 0 })
  const swipeStartRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  })

  const photosById = useMemo(
    () => Object.fromEntries(state.photos.map((p) => [p.id, p])),
    [state.photos],
  )
  const momentsById = useMemo(
    () => Object.fromEntries(state.moments.map((m) => [m.id, m])),
    [state.moments],
  )

  // Filtered triage deck (supports instant search across filename, moment title, camera, RAW, badges, and notes)
  const deckPhotos = useMemo(() => {
    const q = filterQuery.trim().toLowerCase()
    return state.triage_order
      .map((id) => photosById[id])
      .filter((p): p is PhotoItem => {
        if (!p) return false
        if (onlyUnreviewed && p.status !== 'unreviewed') return false
        if (!q) return true
        const m = momentsById[p.moment_id]
        const hay = [
          p.display_filename,
          p.folder_name,
          p.camera_summary ?? '',
          p.caption,
          p.captured_at,
          m?.title ?? '',
          m?.subtitle ?? '',
          p.has_raw ? 'raw' : '',
          ...p.badges.map((b) => b.label),
        ]
          .join(' ')
          .toLowerCase()
        return hay.includes(q)
      })
  }, [state.triage_order, photosById, momentsById, filterQuery, onlyUnreviewed])

  const activePhoto: PhotoItem | null = useMemo(() => {
    const curId = state.batch.current_cursor_photo_id
    if (curId && deckPhotos.some((p) => p.id === curId)) {
      return photosById[curId] ?? deckPhotos[0] ?? null
    }
    return deckPhotos[0] ?? null
  }, [state.batch.current_cursor_photo_id, deckPhotos, photosById])

  const activeIndex = useMemo(
    () => (activePhoto ? deckPhotos.findIndex((p) => p.id === activePhoto.id) : -1),
    [deckPhotos, activePhoto],
  )

  const activeMoment = activePhoto ? momentsById[activePhoto.moment_id] : null

  // Sync caption input when active photo changes
  useEffect(() => {
    setCaptionDraft(activePhoto?.caption ?? '')
  }, [activePhoto?.id, activePhoto?.caption])

  // Preload the next 8 previews & thumbnails into browser memory for zero-lag flipping!
  useEffect(() => {
    if (activeIndex < 0) return
    const upcoming = deckPhotos.slice(activeIndex + 1, activeIndex + 9)
    const preloaded: HTMLImageElement[] = []
    for (const p of upcoming) {
      const imgPrev = new Image()
      imgPrev.fetchPriority = 'low'
      imgPrev.src = p.preview_url
      preloaded.push(imgPrev)

      const imgThumb = new Image()
      imgThumb.fetchPriority = 'low'
      imgThumb.src = p.thumb_url
      preloaded.push(imgThumb)
    }
  }, [activeIndex, deckPhotos])

  // Fullscreen state listener
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await (containerRef.current ?? document.documentElement).requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      // ignore if blocked by iframe permissions
    }
  }, [])

  const computeNextCursor = useCallback(
    (currentId: string): string | null => {
      const idx = deckPhotos.findIndex((p) => p.id === currentId)
      if (idx < 0) return deckPhotos[0]?.id ?? null
      // Prefer next unreviewed ahead, else next card, else stay
      for (let i = idx + 1; i < deckPhotos.length; i++) {
        if (deckPhotos[i].status === 'unreviewed') return deckPhotos[i].id
      }
      if (idx + 1 < deckPhotos.length) return deckPhotos[idx + 1].id
      for (let i = 0; i < idx; i++) {
        if (deckPhotos[i].status === 'unreviewed') return deckPhotos[i].id
      }
      return currentId
    },
    [deckPhotos],
  )

  const triggerDecision = useCallback(
    async (status: PhotoStatus) => {
      if (!activePhoto) return
      // Save any pending caption edit before advancing
      if (captionDraft !== activePhoto.caption) {
        await onUpdatePhoto(activePhoto.id, { caption: captionDraft })
      }
      const nextId = computeNextCursor(activePhoto.id)
      await onDecide(activePhoto.id, status, nextId)
    },
    [activePhoto, captionDraft, computeNextCursor, onDecide, onUpdatePhoto],
  )

  const stepRelative = useCallback(
    (delta: number) => {
      if (activeIndex < 0 || deckPhotos.length === 0) return
      const nextIdx = Math.max(0, Math.min(deckPhotos.length - 1, activeIndex + delta))
      const target = deckPhotos[nextIdx]
      if (target && target.id !== activePhoto?.id) {
        onCursorChange(target.id)
      }
    },
    [activeIndex, deckPhotos, activePhoto?.id, onCursorChange],
  )

  // Keyboard shortcuts: P / Right = Print, M / Up = Maybe, S / Left = Skip, C = Compare, F = Fullscreen, U / Ctrl+Z = Undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (compareOpen) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (state.batch.undo_available) void onUndo()
        return
      }

      switch (e.key) {
        case 'p':
        case 'P':
        case 'ArrowRight':
          e.preventDefault()
          void triggerDecision('print')
          break
        case 'm':
        case 'M':
        case 'ArrowUp':
          e.preventDefault()
          void triggerDecision('maybe')
          break
        case 's':
        case 'S':
        case 'ArrowLeft':
          e.preventDefault()
          void triggerDecision('skip')
          break
        case 'c':
        case 'C':
          e.preventDefault()
          if (activePhoto) setCompareOpen(true)
          break
        case 'f':
        case 'F':
          e.preventDefault()
          void toggleFullscreen()
          break
        case 'u':
        case 'U':
          e.preventDefault()
          if (state.batch.undo_available) void onUndo()
          break
        case 'l':
        case 'L':
          e.preventDefault()
          if (activePhoto) {
            void onUpdatePhoto(activePhoto.id, { is_favorite: !activePhoto.is_favorite })
          }
          break
        case '[':
          e.preventDefault()
          stepRelative(-1)
          break
        case ']':
          e.preventDefault()
          stepRelative(1)
          break
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    compareOpen,
    state.batch.undo_available,
    activePhoto,
    onUndo,
    triggerDecision,
    toggleFullscreen,
    onUpdatePhoto,
    stepRelative,
  ])

  // Candidates for side-by-side Compare (`C`): all frames in burst stack, or neighboring frames in same Moment
  const compareCandidates = useMemo(() => {
    if (!activePhoto) return []
    const stackPeers = state.photos.filter((p) => p.stack_id === activePhoto.stack_id)
    if (stackPeers.length > 1) return stackPeers
    const momentPeers = state.photos.filter(
      (p) => p.moment_id === activePhoto.moment_id && p.is_stack_primary,
    )
    if (momentPeers.length > 1) {
      const idx = momentPeers.findIndex((p) => p.id === activePhoto.id)
      const start = Math.max(0, idx - 1)
      return momentPeers.slice(start, start + 3)
    }
    return [activePhoto]
  }, [activePhoto, state.photos])

  // Pointer / touch swipe handlers on photo card
  const onCardPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    swipeStartRef.current = { x: e.clientX, y: e.clientY, active: true }
  }

  const onCardPointerMove = (e: React.PointerEvent) => {
    if (!swipeStartRef.current.active) return
    const dx = e.clientX - swipeStartRef.current.x
    const dy = e.clientY - swipeStartRef.current.y
    if (Math.hypot(dx, dy) > 8) {
      setSwipeOffset({ x: dx * 0.45, y: dy * 0.35 })
    }
  }

  const onCardPointerUp = (e: React.PointerEvent) => {
    if (!swipeStartRef.current.active) return
    const dx = e.clientX - swipeStartRef.current.x
    const dy = e.clientY - swipeStartRef.current.y
    swipeStartRef.current.active = false
    setSwipeOffset({ x: 0, y: 0 })

    if (Math.abs(dx) > 95 && Math.abs(dx) > Math.abs(dy)) {
      if (dx > 0) void triggerDecision('print')
      else void triggerDecision('skip')
    } else if (dy < -85 && Math.abs(dy) > Math.abs(dx)) {
      void triggerDecision('maybe')
    }
  }

  const handleCaptionBlur = () => {
    if (activePhoto && captionDraft !== activePhoto.caption) {
      void onUpdatePhoto(activePhoto.id, { caption: captionDraft })
    }
  }

  const toggleCropOverlay = () => {
    const next = !showCropGuide
    setShowCropGuide(next)
    onToggleCropGuidePersist(next)
  }

  const targetCount = state.batch.target_count
  const printCount = state.stats.print_count

  return (
    <div
      ref={containerRef}
      className="mx-auto max-w-6xl px-3 sm:px-6 py-4 sm:py-6 flex flex-col gap-4"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Top Moment Progress & Quick-Search Bar */}
      <div
        className="rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-hairline)',
        }}
      >
        {/* Moment Selector + Per-Moment Progress */}
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div>
            <label htmlFor="moment-jump-select" className="sr-only">
              Jump to Moment
            </label>
            <select
              id="moment-jump-select"
              value={activeMoment?.id ?? ''}
              onChange={(e) => {
                const momId = e.target.value
                const firstInMom = state.photos.find(
                  (p) => p.moment_id === momId && p.is_stack_primary,
                )
                if (firstInMom) onCursorChange(firstInMom.id)
              }}
              className="font-editorial text-base sm:text-lg font-medium rounded-lg px-2.5 py-1 cursor-pointer focus:outline-none"
              style={{
                backgroundColor: 'var(--bg-mat)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            >
              {state.moments.map((m, idx) => (
                <option key={m.id} value={m.id}>
                  {idx + 1}. {m.title} ({m.reviewed_cards}/{m.triage_cards})
                </option>
              ))}
            </select>
          </div>

          {activeMoment && (
            <div className="min-w-[160px]">
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--ink-secondary)' }}>
                <span>{activeMoment.subtitle}</span>
                <span className="font-tech ml-2">
                  {activeMoment.reviewed_cards}/{activeMoment.triage_cards}
                </span>
              </div>
              <div
                className="h-1.5 w-full rounded-full overflow-hidden mt-1"
                style={{ backgroundColor: 'var(--bg-mat)' }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${
                      activeMoment.triage_cards > 0
                        ? Math.round((activeMoment.reviewed_cards / activeMoment.triage_cards) * 100)
                        : 0
                    }%`,
                    backgroundColor: 'var(--accent-terra)',
                  }}
                />
              </div>
            </div>
          )}

          {state.stats.duplicates_stacked > 0 && (
            <span
              className="hidden lg:inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px]"
              style={{
                backgroundColor: 'var(--bg-mat)',
                color: 'var(--ink-secondary)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <Layers className="h-3 w-3" />
              {state.stats.duplicates_stacked} burst duplicates stacked
            </span>
          )}
        </div>

        {/* Running Print Basket Counter + Tools */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            id="triage-basket-counter-btn"
            type="button"
            onClick={onGoToBasket}
            className="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent-print-soft)',
              color: 'var(--accent-print)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <span>
              {targetCount
                ? `${printCount} / ${targetCount} chosen for Print`
                : `${printCount} chosen for Print`}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>

          <button
            id="triage-undo-btn"
            type="button"
            disabled={!state.batch.undo_available}
            onClick={() => void onUndo()}
            title="Undo last decision (U or Ctrl+Z)"
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-mat)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--ink-primary)',
            }}
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Undo</span>
          </button>

          <button
            id="triage-crop-guide-btn"
            type="button"
            onClick={toggleCropOverlay}
            title="Preview target print crop mask"
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: showCropGuide ? 'var(--accent-terra-soft)' : 'var(--bg-mat)',
              color: showCropGuide ? 'var(--accent-terra)' : 'var(--ink-secondary)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <Crop className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Crop Frame</span>
          </button>

          <button
            id="triage-compare-btn"
            type="button"
            disabled={!activePhoto}
            onClick={() => setCompareOpen(true)}
            title="Compare burst stack or nearby shots side-by-side (C)"
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-mat)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--ink-primary)',
            }}
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Compare</span>
          </button>

          <button
            id="triage-fullscreen-btn"
            type="button"
            onClick={() => void toggleFullscreen()}
            title="Toggle full-screen view (F)"
            aria-label="Toggle full-screen view"
            className="rounded-lg p-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-mat)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--ink-secondary)',
            }}
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Saved Quick-Filter Bar (Save & reuse any search query right in Triage!) */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[240px]">
          <div
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 w-full sm:w-72"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ink-muted)' }} />
            <input
              id="triage-quick-search"
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter by folder, camera, RAW, note…"
              className="w-full bg-transparent text-xs focus:outline-none"
            />
            {filterQuery && (
              <button
                type="button"
                onClick={() => setFilterQuery('')}
                aria-label="Clear filter"
                className="cursor-pointer"
                style={{ color: 'var(--ink-muted)' }}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {filterQuery.trim() && !savedQueries.includes(filterQuery.trim()) && (
            <button
              type="button"
              onClick={() => onSaveQuickQuery(filterQuery.trim())}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-terra-soft)',
                color: 'var(--accent-terra)',
              }}
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Save Search
            </button>
          )}

          {savedQueries.map((q) => (
            <span
              key={q}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px]"
              style={{
                backgroundColor: filterQuery === q ? 'var(--accent-terra-soft)' : 'var(--bg-mat)',
                color: filterQuery === q ? 'var(--accent-terra)' : 'var(--ink-secondary)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <button
                type="button"
                onClick={() => setFilterQuery(filterQuery === q ? '' : q)}
                className="cursor-pointer font-medium"
              >
                {q}
              </button>
              <button
                type="button"
                onClick={() => onDeleteQuickQuery(q)}
                aria-label={`Remove saved filter ${q}`}
                className="opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none" style={{ color: 'var(--ink-secondary)' }}>
          <input
            type="checkbox"
            checked={onlyUnreviewed}
            onChange={(e) => setOnlyUnreviewed(e.target.checked)}
          />
          Unreviewed only ({state.stats.unreviewed_count})
        </label>
      </div>

      {/* Main Photo Mat Stage */}
      {!activePhoto ? (
        <div
          className="photo-mat rounded-2xl p-12 text-center space-y-4"
          style={{ backgroundColor: 'var(--bg-surface)' }}
        >
          <h2 className="font-editorial text-2xl">
            {onlyUnreviewed && state.stats.unreviewed_count === 0
              ? 'Every frame in this batch has been reviewed.'
              : 'No frames match that filter.'}
          </h2>
          <p className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
            {state.stats.print_count} photos in your Print Basket · {state.stats.maybe_count} in Maybe shortlist.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            {(onlyUnreviewed || filterQuery) && (
              <button
                type="button"
                onClick={() => {
                  setOnlyUnreviewed(false)
                  setFilterQuery('')
                }}
                className="rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-mat)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                Show All Frames
              </button>
            )}
            <button
              type="button"
              onClick={onGoToBasket}
              className="inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-terra)', color: '#fff' }}
            >
              Review Print Basket & Crops
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          <div className="relative flex items-center justify-center">
            {/* Prev card button */}
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => stepRelative(-1)}
              aria-label="Previous photo"
              title="Previous photo ([)"
              className="hidden sm:flex absolute left-1 z-20 h-10 w-10 items-center justify-center rounded-full disabled:opacity-25 cursor-pointer transition-opacity"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            {/* Archival Mat Frame */}
            <div
              onPointerDown={onCardPointerDown}
              onPointerMove={onCardPointerMove}
              onPointerUp={onCardPointerUp}
              onPointerCancel={onCardPointerUp}
              className={`photo-mat w-full max-w-4xl rounded-2xl p-3 sm:p-5 select-none transition-transform duration-100 ${
                activePhoto.stack_size > 1 ? 'stack-card-shadow' : ''
              }`}
              style={{
                backgroundColor: 'var(--bg-surface)',
                transform: `translate(${swipeOffset.x}px, ${swipeOffset.y}px) rotate(${
                  swipeOffset.x * 0.02
                }deg)`,
              }}
            >
              {/* Card Top Meta Row */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-tech font-medium">
                    {activeIndex + 1} / {deckPhotos.length}
                  </span>
                  <span className="font-tech" style={{ color: 'var(--ink-secondary)' }}>
                    {activePhoto.display_filename}
                  </span>
                  {activePhoto.is_raw_jpeg_pair && (
                    <span
                      className="font-tech rounded px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: 'var(--bg-mat)',
                        border: '1px solid var(--border-strong)',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      RAW+JPG PAIRED
                    </span>
                  )}
                  {activePhoto.stack_size > 1 && (
                    <button
                      type="button"
                      onClick={() => setCompareOpen(true)}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--accent-terra-soft)',
                        color: 'var(--accent-terra)',
                      }}
                    >
                      <Layers className="h-3 w-3" />
                      Stack of {activePhoto.stack_size} (Sharpest picked · Compare C)
                    </button>
                  )}
                </div>

                {/* Gentle Visual Quality Badges (ONLY warnings that matter!) */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {activePhoto.badges.map((b) => (
                    <span
                      key={b.kind}
                      title={b.detail}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor:
                          b.severity === 'warn' ? 'var(--accent-warn-soft)' : 'var(--accent-maybe-soft)',
                        color: b.severity === 'warn' ? 'var(--accent-warn)' : 'var(--accent-maybe)',
                      }}
                    >
                      <AlertTriangle className="h-3 w-3" />
                      {b.label}
                    </span>
                  ))}

                  {activePhoto.status !== 'unreviewed' && (
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase"
                      style={{
                        backgroundColor:
                          activePhoto.status === 'print'
                            ? 'var(--accent-print-soft)'
                            : activePhoto.status === 'maybe'
                              ? 'var(--accent-maybe-soft)'
                              : 'var(--bg-mat)',
                        color:
                          activePhoto.status === 'print'
                            ? 'var(--accent-print)'
                            : activePhoto.status === 'maybe'
                              ? 'var(--accent-maybe)'
                              : 'var(--ink-muted)',
                      }}
                    >
                      {activePhoto.status}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      void onUpdatePhoto(activePhoto.id, { is_favorite: !activePhoto.is_favorite })
                    }
                    title="Bookmark to personal Favorites archive (L)"
                    aria-label="Toggle Favorite"
                    className="rounded-full p-1 cursor-pointer"
                    style={{
                      color: activePhoto.is_favorite ? 'var(--accent-terra)' : 'var(--ink-muted)',
                    }}
                  >
                    <Heart
                      className="h-4 w-4"
                      fill={activePhoto.is_favorite ? 'currentColor' : 'none'}
                    />
                  </button>
                </div>
              </div>

              {/* Hero Image Container — fetchpriority="high" per Modern Web Guidance */}
              <div
                className="relative z-10 flex items-center justify-center rounded-xl overflow-hidden"
                style={{
                  backgroundColor: 'var(--bg-mat)',
                  height: isFullscreen ? 'calc(100vh - 250px)' : 'min(60vh, 560px)',
                }}
              >
                <div
                  className="relative inline-flex items-center justify-center max-h-full max-w-full"
                  style={{
                    aspectRatio: `${activePhoto.width} / ${activePhoto.height}`,
                    maxHeight: '100%',
                    maxWidth: '100%',
                  }}
                >
                  <img
                    key={activePhoto.id}
                    src={activePhoto.preview_url}
                    alt={activePhoto.display_filename}
                    fetchPriority="high"
                    draggable={false}
                    className="max-h-full max-w-full object-contain block"
                  />

                  {/* Optional Target Print Crop Preview Overlay */}
                  {showCropGuide && (
                    <div
                      className="absolute pointer-events-none"
                      style={{
                        left: `${activePhoto.crop_metrics.crop_norm.x * 100}%`,
                        top: `${activePhoto.crop_metrics.crop_norm.y * 100}%`,
                        width: `${activePhoto.crop_metrics.crop_norm.w * 100}%`,
                        height: `${activePhoto.crop_metrics.crop_norm.h * 100}%`,
                        boxShadow: '0 0 0 9999px rgba(12, 11, 10, 0.48)',
                        border: '1.5px solid rgba(255, 255, 255, 0.88)',
                      }}
                    >
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-black/65 px-1.5 py-0.5 font-tech text-[10px] text-white">
                        {activePhoto.crop_metrics.preset_label} · {activePhoto.crop_metrics.effective_dpi} DPI
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Subtle EXIF & Print DPI Footer */}
              <div
                className="relative z-10 mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <span>
                  {activePhoto.captured_at.replace('T', ' ')}
                  {activePhoto.camera_summary ? ` · ${activePhoto.camera_summary}` : ''}
                </span>
                <span className="font-tech">
                  {activePhoto.width}×{activePhoto.height} ({activePhoto.megapixels} MP) · ~
                  {activePhoto.crop_metrics.effective_dpi} DPI at{' '}
                  {activePhoto.crop_metrics.preset_label}
                </span>
              </div>
            </div>

            {/* Next card button */}
            <button
              type="button"
              disabled={activeIndex >= deckPhotos.length - 1}
              onClick={() => stepRelative(1)}
              aria-label="Next photo"
              title="Next photo (])"
              className="hidden sm:flex absolute right-1 z-20 h-10 w-10 items-center justify-center rounded-full disabled:opacity-25 cursor-pointer transition-opacity"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          {/* Bottom Decision Dock + Memory Note / Caption */}
          <div
            className="mx-auto w-full max-w-4xl rounded-2xl p-3.5 sm:p-4 grid md:grid-cols-12 gap-3 items-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            {/* Memory Note Input */}
            <div className="md:col-span-5">
              <label htmlFor="triage-memory-note" className="sr-only">
                Memory note or print-back caption
              </label>
              <input
                id="triage-memory-note"
                type="text"
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                onBlur={handleCaptionBlur}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur()
                  }
                }}
                placeholder="Write a short memory note or print-back caption…"
                className="w-full rounded-xl px-3 py-2 text-xs focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  border: '1px solid var(--border-hairline)',
                  color: 'var(--ink-primary)',
                }}
              />
            </div>

            {/* Three Triage Decision Buttons */}
            <div className="md:col-span-7 flex items-center justify-end gap-2">
              <button
                id="decide-skip-btn"
                type="button"
                onClick={() => void triggerDecision('skip')}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer transition-transform active:scale-98"
                style={{
                  backgroundColor:
                    activePhoto.status === 'skip' ? 'var(--bg-elevated)' : 'var(--bg-mat)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--ink-primary)',
                }}
              >
                <X className="h-3.5 w-3.5" />
                <span>Skip</span>
                <span className="kbd-cap hidden sm:inline-flex">S / ←</span>
              </button>

              <button
                id="decide-maybe-btn"
                type="button"
                onClick={() => void triggerDecision('maybe')}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer transition-transform active:scale-98"
                style={{
                  backgroundColor: 'var(--accent-maybe-soft)',
                  border: '1px solid var(--border-hairline)',
                  color: 'var(--accent-maybe)',
                }}
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>Maybe</span>
                <span className="kbd-cap hidden sm:inline-flex">M / ↑</span>
              </button>

              <button
                id="decide-print-btn"
                type="button"
                onClick={() => void triggerDecision('print')}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold cursor-pointer transition-transform active:scale-98"
                style={{
                  backgroundColor: 'var(--accent-print)',
                  color: '#ffffff',
                }}
              >
                <Check className="h-4 w-4" />
                <span>Print</span>
                <span
                  className="font-tech text-[10px] px-1.5 py-0.5 rounded hidden sm:inline-block"
                  style={{ backgroundColor: 'rgba(255,255,255,0.2)' }}
                >
                  P / →
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Synchronized Loupe Modal (C) */}
      <CompareDialog
        open={compareOpen}
        candidates={compareCandidates}
        activePhotoId={activePhoto?.id ?? ''}
        onPickAndPrint={async (photoId) => {
          if (activePhoto && photoId !== activePhoto.id) {
            const target = photosById[photoId]
            if (target && target.stack_id === activePhoto.stack_id) {
              await onPromoteStackFrame(photoId, true)
              return
            }
          }
          const nextId = activePhoto ? computeNextCursor(activePhoto.id) : null
          await onDecide(photoId, 'print', nextId)
        }}
        onMakePrimaryOnly={async (photoId) => {
          await onPromoteStackFrame(photoId, false)
        }}
        onClose={() => setCompareOpen(false)}
      />
    </div>
  )
}
