import { Aperture, Check, FolderKanban, Layers, Printer, ShoppingBag } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { BasketView } from './components/BasketView'
import { ExportView } from './components/ExportView'
import { SetupView } from './components/SetupView'
import { ThemeToggle } from './components/ThemeToggle'
import { TriageView } from './components/TriageView'
import type {
  AppConfig,
  BatchState,
  BatchSummary,
  PersistedAppState,
  PhotoItem,
  PhotoStatus,
  SavedSearch,
  WorkflowStage,
} from './types'

export function App() {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [recentBatches, setRecentBatches] = useState<BatchSummary[]>([])
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([])
  const [persistedState, setPersistedState] = useState<PersistedAppState>({})
  const [batchState, setBatchState] = useState<BatchState | null>(null)
  const [stage, setStage] = useState<WorkflowStage>('setup')
  const [lastSavedLabel, setLastSavedLabel] = useState<string>('All state saved locally')
  const [bootLoading, setBootLoading] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)

  const markSavedNow = useCallback(() => {
    const now = new Date()
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    setLastSavedLabel(`Saved ${hh}:${mm}`)
  }, [])

  const refreshBatches = useCallback(async () => {
    const res = await api.listBatches()
    setRecentBatches(res.batches)
  }, [])

  const patchGlobalState = useCallback(
    async (updates: Partial<PersistedAppState>) => {
      setPersistedState((prev) => ({ ...prev, ...updates }))
      try {
        const res = await api.patchAppState(updates)
        setPersistedState(res.state)
        markSavedNow()
      } catch {
        // non-fatal
      }
    },
    [markSavedNow],
  )

  // Initial boot: load config, saved searches, recent batches, and automatically restore active session if present!
  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      try {
        const [cfg, batchList, searchList, appSt] = await Promise.all([
          api.getConfig(),
          api.listBatches(),
          api.listSavedSearches(),
          api.getAppState(),
        ])
        if (cancelled) return
        setConfig(cfg)
        setRecentBatches(batchList.batches)
        setSavedSearches(searchList.searches)
        setPersistedState(appSt.state)

        const activeId = appSt.state.active_batch_id
        if (activeId) {
          const matching = batchList.batches.find((b) => b.id === activeId)
          if (matching && (matching.scan_status === 'completed' || matching.scan_status === 'stopped')) {
            try {
              const hydrated = await api.getBatch(activeId)
              if (!cancelled) {
                setBatchState(hydrated)
                const restoredStage = hydrated.batch.current_stage
                setStage(restoredStage === 'setup' ? 'triage' : restoredStage)
              }
            } catch {
              // fallback to setup table
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : 'Could not reach local photo engine')
        }
      } finally {
        if (!cancelled) setBootLoading(false)
      }
    }
    void boot()
    return () => {
      cancelled = true
    }
  }, [])

  const openBatch = async (batchId: string, forceStage?: WorkflowStage) => {
    const hydrated = await api.getBatch(batchId)
    setBatchState(hydrated)
    const nextStage =
      forceStage ?? (hydrated.batch.current_stage === 'setup' ? 'triage' : hydrated.batch.current_stage)
    setStage(nextStage)
    markSavedNow()
    await refreshBatches()
  }

  const switchStage = async (nextStage: WorkflowStage) => {
    setStage(nextStage)
    if (nextStage === 'setup') {
      await patchGlobalState({ active_batch_id: null })
      await refreshBatches()
      return
    }
    if (batchState) {
      const updated = await api.updateBatch(batchState.batch.id, { current_stage: nextStage })
      setBatchState(updated)
      await patchGlobalState({ active_batch_id: batchState.batch.id })
      markSavedNow()
    }
  }

  const handleDeleteBatch = async (batchId: string) => {
    await api.deleteBatch(batchId)
    if (batchState?.batch.id === batchId) {
      setBatchState(null)
      setStage('setup')
    }
    await refreshBatches()
  }

  // Optimistic / instant photo decision update in state
  const applyUpdatedPhotoInState = (
    prev: BatchState,
    updatedPhoto: PhotoItem,
    cursorId?: string | null,
    undoAvail?: boolean,
  ): BatchState => {
    const nextPhotos = prev.photos.map((p) => (p.id === updatedPhoto.id ? updatedPhoto : p))
    const printPhotos = nextPhotos
      .filter((p) => p.status === 'print')
      .sort((a, b) => (a.basket_order ?? 999999) - (b.basket_order ?? 999999) || a.captured_ts - b.captured_ts)
    const maybeCount = nextPhotos.filter((p) => p.status === 'maybe').length
    const skipCount = nextPhotos.filter((p) => p.is_stack_primary && p.status === 'skip').length
    const unrevCount = nextPhotos.filter((p) => p.is_stack_primary && p.status === 'unreviewed').length
    const favCount = nextPhotos.filter((p) => p.is_favorite).length

    const nextMoments = prev.moments.map((m) => {
      const mPhotos = nextPhotos.filter((p) => p.moment_id === m.id)
      const primaries = mPhotos.filter((p) => p.is_stack_primary)
      return {
        ...m,
        reviewed_cards: primaries.filter((p) => p.status !== 'unreviewed').length,
        print_count: mPhotos.filter((p) => p.status === 'print').length,
        maybe_count: mPhotos.filter((p) => p.status === 'maybe').length,
      }
    })

    const nextTimeline = prev.story_timeline.map((tm) => {
      const mInMonth = nextMoments.filter((m) => m.month_key === tm.month_key)
      return {
        ...tm,
        covered_moments: mInMonth.filter((m) => m.print_count > 0).length,
        print_count: mInMonth.reduce((acc, m) => acc + m.print_count, 0),
        maybe_count: mInMonth.reduce((acc, m) => acc + m.maybe_count, 0),
      }
    })

    return {
      ...prev,
      batch: {
        ...prev.batch,
        current_cursor_photo_id:
          cursorId !== undefined ? cursorId : prev.batch.current_cursor_photo_id,
        undo_available: undoAvail !== undefined ? undoAvail : prev.batch.undo_available,
      },
      stats: {
        ...prev.stats,
        print_count: printPhotos.length,
        maybe_count: maybeCount,
        skip_count: skipCount,
        unreviewed_count: unrevCount,
        favorite_count: favCount,
      },
      moments: nextMoments,
      story_timeline: nextTimeline,
      basket_order: printPhotos.map((p) => p.id),
      photos: nextPhotos,
    }
  }

  const handleDecide = async (
    photoId: string,
    status: PhotoStatus,
    nextCursorId: string | null,
  ) => {
    if (!batchState) return
    const res = await api.decidePhoto(batchState.batch.id, {
      photo_id: photoId,
      status,
      next_cursor_photo_id: nextCursorId,
    })
    setBatchState((prev) =>
      prev ? applyUpdatedPhotoInState(prev, res.photo, res.cursor_photo_id, res.undo_available) : prev,
    )
    markSavedNow()
  }

  const handleUndo = async () => {
    if (!batchState) return
    const res = await api.undoDecision(batchState.batch.id)
    setBatchState((prev) =>
      prev ? applyUpdatedPhotoInState(prev, res.photo, res.cursor_photo_id, res.undo_available) : prev,
    )
    markSavedNow()
  }

  const handleCursorChange = (photoId: string) => {
    if (!batchState) return
    setBatchState((prev) =>
      prev
        ? {
            ...prev,
            batch: { ...prev.batch, current_cursor_photo_id: photoId },
          }
        : prev,
    )
    void api.updateBatch(batchState.batch.id, { current_cursor_photo_id: photoId }).then(() => {
      markSavedNow()
    })
  }

  const handleUpdatePhoto = async (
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
  ) => {
    const res = await api.updatePhoto(photoId, updates)
    setBatchState((prev) => (prev ? applyUpdatedPhotoInState(prev, res.photo) : prev))
    markSavedNow()
  }

  const handlePromoteStackFrame = async (photoId: string, alsoAddToPrint: boolean) => {
    if (!batchState) return
    const nextState = await api.promoteFrame(batchState.batch.id, photoId, alsoAddToPrint)
    setBatchState(nextState)
    markSavedNow()
  }

  const handleReorderBasket = async (photoIds: string[]) => {
    if (!batchState) return
    setBatchState((prev) => (prev ? { ...prev, basket_order: photoIds } : prev))
    await api.reorderBasket(batchState.batch.id, photoIds)
    markSavedNow()
  }

  const savedQuickQueries = persistedState.saved_quick_queries ?? []
  const handleSaveQuickQuery = (q: string) => {
    const next = Array.from(new Set([q, ...savedQuickQueries])).slice(0, 12)
    void patchGlobalState({ saved_quick_queries: next })
  }
  const handleDeleteQuickQuery = (q: string) => {
    const next = savedQuickQueries.filter((item) => item !== q)
    void patchGlobalState({ saved_quick_queries: next })
  }

  if (bootLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: 'var(--ink-secondary)' }}>
        Opening your local print worktable…
      </div>
    )
  }

  if (bootError || !config) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div
          className="max-w-md rounded-2xl p-6 space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          <h1 className="font-editorial text-2xl">Local Engine Offline</h1>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
            {bootError ?? 'Start the local FastAPI photo server on port 8000 and refresh.'}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Calm Personal Top Navigation Bar */}
      <nav
        aria-label="Workflow navigation"
        className="sticky top-0 z-30 border-b px-4 sm:px-6 py-2.5"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          {/* Left: Personal Wordmark & Active Batch */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => void switchStage('setup')}
              className="flex items-center gap-2 text-left cursor-pointer"
            >
              <Aperture className="h-5 w-5 shrink-0" style={{ color: 'var(--accent-terra)' }} />
              <span className="font-editorial text-lg font-medium tracking-tight">
                Memory Machine
              </span>
            </button>

            {batchState && stage !== 'setup' && (
              <span
                className="hidden md:inline-block truncate max-w-[220px] text-xs pl-3 border-l"
                style={{
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--ink-secondary)',
                }}
                title={batchState.batch.name}
              >
                {batchState.batch.name}
              </span>
            )}
          </div>

          {/* Center: 4-Stage Finite Session Switcher */}
          <div
            className="flex items-center gap-1 rounded-full p-1 text-xs"
            style={{
              backgroundColor: 'var(--bg-mat)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <button
              id="nav-stage-setup"
              type="button"
              onClick={() => void switchStage('setup')}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors cursor-pointer"
              style={{
                backgroundColor: stage === 'setup' ? 'var(--bg-surface)' : 'transparent',
                color: stage === 'setup' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
              }}
            >
              <FolderKanban className="h-3.5 w-3.5" />
              <span>Batches</span>
            </button>

            <button
              id="nav-stage-triage"
              type="button"
              disabled={!batchState}
              onClick={() => void switchStage('triage')}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors disabled:opacity-35 cursor-pointer"
              style={{
                backgroundColor: stage === 'triage' ? 'var(--bg-surface)' : 'transparent',
                color: stage === 'triage' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
              }}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Triage</span>
              {batchState && (
                <span className="font-tech text-[10px] opacity-75">
                  ({batchState.stats.unreviewed_count})
                </span>
              )}
            </button>

            <button
              id="nav-stage-basket"
              type="button"
              disabled={!batchState}
              onClick={() => void switchStage('basket')}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors disabled:opacity-35 cursor-pointer"
              style={{
                backgroundColor: stage === 'basket' ? 'var(--bg-surface)' : 'transparent',
                color: stage === 'basket' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
              }}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Basket</span>
              {batchState && (
                <span className="font-tech text-[10px]">
                  {batchState.batch.target_count
                    ? `${batchState.stats.print_count}/${batchState.batch.target_count}`
                    : batchState.stats.print_count}
                </span>
              )}
            </button>

            <button
              id="nav-stage-export"
              type="button"
              disabled={!batchState}
              onClick={() => void switchStage('export')}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors disabled:opacity-35 cursor-pointer"
              style={{
                backgroundColor: stage === 'export' ? 'var(--bg-surface)' : 'transparent',
                color: stage === 'export' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
              }}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Export</span>
            </button>
          </div>

          {/* Right: Quiet Auto-Save Indicator & Light/Darkroom Toggle */}
          <div className="flex items-center gap-2.5">
            <span
              className="hidden lg:inline-flex items-center gap-1 text-[11px]"
              style={{ color: 'var(--ink-muted)' }}
              title="Every decision, crop position, search, and pause point saves automatically to local SQLite"
            >
              <Check className="h-3 w-3" style={{ color: 'var(--accent-print)' }} />
              {lastSavedLabel}
            </span>
            <ThemeToggle />
          </div>
        </div>
      </nav>

      {/* Active Stage Workspace */}
      <main className="flex-1">
        {stage === 'setup' || !batchState ? (
          <SetupView
            config={config}
            recentBatches={recentBatches}
            savedSearches={savedSearches}
            persistedState={persistedState}
            onSavedSearchesChange={setSavedSearches}
            onPersistDraft={(draft) => void patchGlobalState({ draft_setup: draft })}
            onBatchReady={(batchId) => openBatch(batchId, 'triage')}
            onRefreshBatches={refreshBatches}
            onDeleteBatch={handleDeleteBatch}
          />
        ) : stage === 'triage' ? (
          <TriageView
            state={batchState}
            savedQueries={savedQuickQueries}
            showCropGuideInitial={Boolean(persistedState.triage_show_crop)}
            onSaveQuickQuery={handleSaveQuickQuery}
            onDeleteQuickQuery={handleDeleteQuickQuery}
            onToggleCropGuidePersist={(val) => void patchGlobalState({ triage_show_crop: val })}
            onDecide={handleDecide}
            onUndo={handleUndo}
            onCursorChange={handleCursorChange}
            onUpdatePhoto={handleUpdatePhoto}
            onPromoteStackFrame={handlePromoteStackFrame}
            onGoToBasket={() => void switchStage('basket')}
          />
        ) : stage === 'basket' ? (
          <BasketView
            config={config}
            state={batchState}
            activeTab={persistedState.basket_tab ?? 'print'}
            groupBy={persistedState.basket_group_by ?? 'sequence'}
            savedQueries={savedQuickQueries}
            onTabChange={(tab) => void patchGlobalState({ basket_tab: tab })}
            onGroupByChange={(mode) => void patchGlobalState({ basket_group_by: mode })}
            onSaveQuickQuery={handleSaveQuickQuery}
            onDeleteQuickQuery={handleDeleteQuickQuery}
            onUpdatePhoto={handleUpdatePhoto}
            onReorderBasket={handleReorderBasket}
            onJumpToMomentInTriage={(monthKey) => {
              const targetMoment = batchState.moments.find((m) => m.month_key === monthKey)
              if (targetMoment) {
                const firstPhoto = batchState.photos.find(
                  (p) => p.moment_id === targetMoment.id && p.is_stack_primary,
                )
                if (firstPhoto) handleCursorChange(firstPhoto.id)
              }
              void switchStage('triage')
            }}
            onGoToExport={() => void switchStage('export')}
          />
        ) : (
          <ExportView
            config={config}
            state={batchState}
            onExportComplete={async () => {
              const refreshed = await api.getBatch(batchState.batch.id)
              setBatchState(refreshed)
              await refreshBatches()
              markSavedNow()
            }}
          />
        )}
      </main>
    </div>
  )
}

export default App
