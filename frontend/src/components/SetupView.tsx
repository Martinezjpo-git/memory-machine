import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Calendar,
  FileImage,
  FolderPlus,
  History,
  Lock,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type {
  AppConfig,
  BatchSummary,
  PersistedAppState,
  SavedSearch,
  ScanProgress,
} from '../types'
import { FolderBrowserDialog } from './FolderBrowserDialog'

interface SetupViewProps {
  config: AppConfig
  recentBatches: BatchSummary[]
  savedSearches: SavedSearch[]
  persistedState: PersistedAppState
  onSavedSearchesChange: (searches: SavedSearch[]) => void
  onPersistDraft: (draft: NonNullable<PersistedAppState['draft_setup']>) => void
  onBatchReady: (batchId: string) => Promise<void>
  onRefreshBatches: () => Promise<void>
  onDeleteBatch: (batchId: string) => Promise<void>
}

export function SetupView({
  config,
  recentBatches,
  savedSearches,
  persistedState,
  onSavedSearchesChange,
  onPersistDraft,
  onBatchReady,
  onRefreshBatches,
  onDeleteBatch,
}: SetupViewProps) {
  const initialDraft = persistedState.draft_setup

  const [name, setName] = useState(initialDraft?.name ?? '')
  const [folders, setFolders] = useState<string[]>(() => {
    if (initialDraft?.folders && initialDraft.folders.length > 0) {
      return initialDraft.folders
    }
    return config.paths.has_sample_photos ? [config.paths.sample_photos_dir] : []
  })
  const [manualFolder, setManualFolder] = useState('')
  const [presetId, setPresetId] = useState<string>(
    initialDraft?.presetId ?? config.print_presets[0]?.id ?? '4x6',
  )
  const [targetCount, setTargetCount] = useState<number | null>(
    initialDraft !== undefined ? initialDraft.targetCount : 24,
  )
  const [showFilters, setShowFilters] = useState(
    Boolean(initialDraft?.dateFrom || initialDraft?.dateTo || initialDraft?.folderFilter),
  )
  const [dateFrom, setDateFrom] = useState(initialDraft?.dateFrom ?? '')
  const [dateTo, setDateTo] = useState(initialDraft?.dateTo ?? '')
  const [folderFilter, setFolderFilter] = useState(initialDraft?.folderFilter ?? '')
  const [useGpsGrouping, setUseGpsGrouping] = useState(initialDraft?.useGpsGrouping ?? true)

  const [browserOpen, setBrowserOpen] = useState(false)
  const [activeScan, setActiveScan] = useState<ScanProgress | null>(null)
  const [scanActionBusy, setScanActionBusy] = useState(false)
  const [justSavedSearchMsg, setJustSavedSearchMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const draftSaveTimer = useRef<number | null>(null)

  // Auto-save setup form draft to SQLite so closing/reopening preserves every typed filter
  useEffect(() => {
    if (draftSaveTimer.current) window.clearTimeout(draftSaveTimer.current)
    draftSaveTimer.current = window.setTimeout(() => {
      onPersistDraft({
        name,
        folders,
        presetId,
        targetCount,
        dateFrom,
        dateTo,
        folderFilter,
        useGpsGrouping,
      })
    }, 350)
    return () => {
      if (draftSaveTimer.current) window.clearTimeout(draftSaveTimer.current)
    }
  }, [name, folders, presetId, targetCount, dateFrom, dateTo, folderFilter, useGpsGrouping])

  // Poll live per-file progress while a scan is actively running
  useEffect(() => {
    if (!activeScan || activeScan.scan_status !== 'scanning') return

    let cancelled = false
    const timer = window.setInterval(async () => {
      try {
        const prog = await api.getBatchScan(activeScan.batch_id)
        if (cancelled) return
        setActiveScan(prog)
        if (prog.scan_status === 'completed') {
          window.clearInterval(timer)
          await onRefreshBatches()
          await onBatchReady(prog.batch_id)
        } else if (prog.scan_status === 'error') {
          window.clearInterval(timer)
          setError(prog.error ?? 'Scan stopped due to an error.')
          await onRefreshBatches()
        }
      } catch {
        // ignore transient poll hiccup
      }
    }, 110)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [activeScan?.batch_id, activeScan?.scan_status])

  const addFolder = (rawPath: string) => {
    const trimmed = rawPath.trim()
    if (!trimmed) return
    if (!folders.includes(trimmed)) {
      setFolders((prev) => [...prev, trimmed])
    }
    setManualFolder('')
  }

  const removeFolder = (target: string) => {
    setFolders((prev) => prev.filter((f) => f !== target))
  }

  const collectEffectiveFolders = (): string[] => {
    const list = [...folders]
    if (manualFolder.trim() && !list.includes(manualFolder.trim())) {
      list.push(manualFolder.trim())
    }
    return list
  }

  const handleSaveSearchExplicit = async () => {
    const effectiveFolders = collectEffectiveFolders()
    if (effectiveFolders.length === 0) {
      setError('Add at least one folder before saving a search.')
      return
    }
    setError(null)
    try {
      const res = await api.saveSearch({
        label: name || null,
        source_folders: effectiveFolders,
        preset_id: presetId,
        target_count: targetCount,
        date_from: dateFrom || null,
        date_to: dateTo || null,
        folder_filter: folderFilter || null,
        use_gps_grouping: useGpsGrouping,
      })
      onSavedSearchesChange(res.searches)
      setJustSavedSearchMsg(`Saved “${res.search.label}”`)
      window.setTimeout(() => setJustSavedSearchMsg(null), 2600)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save search')
    }
  }

  const applySavedSearch = (s: SavedSearch) => {
    setName(s.label)
    setFolders(s.source_folders)
    setPresetId(s.preset_id)
    setTargetCount(s.target_count)
    setDateFrom(s.date_from ?? '')
    setDateTo(s.date_to ?? '')
    setFolderFilter(s.folder_filter ?? '')
    setUseGpsGrouping(s.use_gps_grouping)
    if (s.date_from || s.date_to || s.folder_filter) {
      setShowFilters(true)
    }
  }

  const launchScan = async (overrideSearch?: SavedSearch) => {
    const effectiveFolders = overrideSearch ? overrideSearch.source_folders : collectEffectiveFolders()
    if (effectiveFolders.length === 0) {
      setError('Choose at least one photo folder on your computer to begin.')
      return
    }
    setError(null)
    setScanActionBusy(true)
    try {
      const res = await api.startBatchScan({
        name: overrideSearch ? overrideSearch.label : name,
        source_folders: effectiveFolders,
        preset_id: overrideSearch ? overrideSearch.preset_id : presetId,
        target_count: overrideSearch ? overrideSearch.target_count : targetCount,
        date_from: (overrideSearch ? overrideSearch.date_from : dateFrom) || null,
        date_to: (overrideSearch ? overrideSearch.date_to : dateTo) || null,
        folder_filter: (overrideSearch ? overrideSearch.folder_filter : folderFilter) || null,
        use_gps_grouping: overrideSearch ? overrideSearch.use_gps_grouping : useGpsGrouping,
      })
      setActiveScan(res.scan)
      const latestSearches = await api.listSavedSearches()
      onSavedSearchesChange(latestSearches.searches)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start scan')
    } finally {
      setScanActionBusy(false)
    }
  }

  const handlePauseScan = async () => {
    if (!activeScan) return
    setScanActionBusy(true)
    try {
      const prog = await api.pauseBatchScan(activeScan.batch_id)
      setActiveScan(prog)
      await onRefreshBatches()
    } finally {
      setScanActionBusy(false)
    }
  }

  const handleResumeScan = async (batchId?: string) => {
    const targetId = batchId ?? activeScan?.batch_id
    if (!targetId) return
    setScanActionBusy(true)
    setError(null)
    try {
      const prog = await api.resumeBatchScan(targetId)
      setActiveScan(prog)
      if (prog.scan_status === 'completed') {
        await onRefreshBatches()
        await onBatchReady(prog.batch_id)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resume scan')
    } finally {
      setScanActionBusy(false)
    }
  }

  const handleStopScan = async (keepPartial: boolean) => {
    if (!activeScan) return
    setScanActionBusy(true)
    try {
      const res = await api.stopBatchScan(activeScan.batch_id, keepPartial)
      await onRefreshBatches()
      if (keepPartial && res.kept_partial) {
        setActiveScan(null)
        await onBatchReady(res.batch_id)
      } else {
        setActiveScan(null)
      }
    } finally {
      setScanActionBusy(false)
    }
  }

  const handleTogglePinSearch = async (s: SavedSearch) => {
    const res = await api.updateSavedSearch(s.id, { is_pinned: !s.is_pinned })
    onSavedSearchesChange(res.searches)
  }

  const handleDeleteSearch = async (s: SavedSearch) => {
    const res = await api.deleteSavedSearch(s.id)
    onSavedSearchesChange(res.searches)
  }

  const presetLabelMap = Object.fromEntries(config.print_presets.map((p) => [p.id, p.label]))

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-8 sm:py-10 space-y-9">
      {/* Personal Header */}
      <header>
        <h1 className="font-editorial text-3xl sm:text-4xl font-normal tracking-tight">
          Your Print Worktable
        </h1>
        <p className="mt-2 max-w-2xl text-sm sm:text-base leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
          Pick a folder from your backlog, step through moments with duplicates tucked out of the way, and gather a
          finished set of prints. Every search, filter, pause point, and decision saves automatically on your computer,
          and your original files are never touched.
        </p>
      </header>

      {/* LIVE FILE SCANNER PANEL (Pause / Resume / Stop + Currently Scanning Filename) */}
      {activeScan && activeScan.scan_status !== 'completed' && (
        <section
          id="live-scanner-panel"
          aria-live="polite"
          className="photo-mat rounded-2xl p-5 sm:p-6 space-y-4"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1.5px solid var(--accent-terra)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{
                    backgroundColor:
                      activeScan.scan_status === 'paused' ? 'var(--accent-maybe)' : 'var(--accent-terra)',
                  }}
                />
                <h2 className="font-editorial text-xl font-medium">
                  {activeScan.scan_status === 'paused'
                    ? 'Scan Paused — Saved Safely'
                    : 'Scanning Photos & Grouping Moments…'}
                </h2>
              </div>
              <p className="text-xs mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
                {activeScan.processed_files} of {activeScan.total_files} logical photos scanned (
                {activeScan.percent}%)
                {activeScan.cached_hits > 0 ? ` · ${activeScan.cached_hits} instant cache hits` : ''}
              </p>
            </div>

            {/* Pause / Resume / Stop Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {activeScan.scan_status === 'scanning' ? (
                <button
                  id="pause-scan-btn"
                  type="button"
                  disabled={scanActionBusy}
                  onClick={() => void handlePauseScan()}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-maybe-soft)',
                    color: 'var(--accent-maybe)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </button>
              ) : (
                <button
                  id="resume-scan-btn"
                  type="button"
                  disabled={scanActionBusy}
                  onClick={() => void handleResumeScan()}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-terra)',
                    color: '#ffffff',
                  }}
                >
                  <Play className="h-3.5 w-3.5" />
                  Resume Scan
                </button>
              )}

              {activeScan.matched_photos_so_far > 0 && (
                <button
                  id="stop-keep-scan-btn"
                  type="button"
                  disabled={scanActionBusy}
                  onClick={() => void handleStopScan(true)}
                  title="Stop scanning now and open the photos already scanned on your worktable"
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-print-soft)',
                    color: 'var(--accent-print)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <Square className="h-3 w-3" />
                  Stop & Sort ({activeScan.matched_photos_so_far})
                </button>
              )}

              <button
                id="stop-discard-scan-btn"
                type="button"
                disabled={scanActionBusy}
                onClick={() => void handleStopScan(false)}
                className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-mat)',
                  color: 'var(--ink-secondary)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <X className="h-3.5 w-3.5" />
                Stop & Cancel
              </button>
            </div>
          </div>

          {/* Progress Bar */}
          <div
            className="h-2 w-full rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-mat)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-150"
              style={{
                width: `${activeScan.percent}%`,
                backgroundColor:
                  activeScan.scan_status === 'paused' ? 'var(--accent-maybe)' : 'var(--accent-terra)',
              }}
            />
          </div>

          {/* Currently Scanning File Readout */}
          <div
            className="flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-mat)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <FileImage className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-terra)' }} />
            <span className="shrink-0 font-medium" style={{ color: 'var(--ink-secondary)' }}>
              {activeScan.scan_status === 'paused' ? 'Paused at:' : 'Currently scanning:'}
            </span>
            <span id="current-scanning-filename" className="font-tech truncate">
              {activeScan.current_file || 'Preparing files…'}
            </span>
          </div>
        </section>
      )}

      {/* SAVED SESSIONS & PAUSED SCANS */}
      {recentBatches.length > 0 && (
        <section aria-labelledby="recent-sessions-heading">
          <div className="flex items-center gap-2 mb-3">
            <History className="h-4 w-4" style={{ color: 'var(--accent-terra)' }} />
            <h2
              id="recent-sessions-heading"
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Saved Sessions & Paused Scans
            </h2>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {recentBatches.map((b) => {
              const isPausedScan = b.scan_status === 'paused' || b.scan_status === 'scanning'
              const progressPct = isPausedScan
                ? b.scan_total_files > 0
                  ? Math.round((b.scan_processed_files / b.scan_total_files) * 100)
                  : 0
                : b.triage_cards > 0
                  ? Math.round((b.reviewed_count / b.triage_cards) * 100)
                  : 0

              return (
                <div
                  key={b.id}
                  className="photo-mat rounded-xl p-4 flex flex-col justify-between gap-3"
                  style={{ backgroundColor: 'var(--bg-surface)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-editorial text-lg font-medium truncate">{b.name}</h3>
                        {isPausedScan && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase shrink-0"
                            style={{
                              backgroundColor: 'var(--accent-maybe-soft)',
                              color: 'var(--accent-maybe)',
                            }}
                          >
                            Scan Paused
                          </span>
                        )}
                      </div>
                      <p className="font-tech text-[11px] mt-0.5 truncate" style={{ color: 'var(--ink-muted)' }}>
                        {presetLabelMap[b.preset_id] ?? b.preset_id} ·{' '}
                        {isPausedScan
                          ? `${b.scan_processed_files} / ${b.scan_total_files} files scanned`
                          : b.target_count
                            ? `${b.print_count} / ${b.target_count} in basket`
                            : `${b.print_count} in basket`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onDeleteBatch(b.id)}
                      title="Remove saved session (originals untouched)"
                      aria-label={`Remove session ${b.name}`}
                      className="rounded-md p-1.5 opacity-65 hover:opacity-100 transition-opacity cursor-pointer"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div>
                    <div
                      className="flex items-center justify-between text-xs mb-1.5"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      <span className="truncate">
                        {isPausedScan
                          ? `Paused on ${b.scan_current_file || 'queue'}`
                          : `Reviewed ${b.reviewed_count} of ${b.triage_cards} frames`}
                      </span>
                      <span className="font-tech text-[11px] shrink-0">{progressPct}%</span>
                    </div>
                    <div
                      className="h-1.5 w-full rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--bg-mat)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${progressPct}%`,
                          backgroundColor: isPausedScan ? 'var(--accent-maybe)' : 'var(--accent-terra)',
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                      {b.scan_status === 'stopped' ? (
                        'Partial scan saved'
                      ) : (
                        <>
                          Stage: <strong className="capitalize font-medium">{b.current_stage}</strong>
                        </>
                      )}
                    </span>

                    {isPausedScan ? (
                      <button
                        id={`resume-scan-batch-${b.id}`}
                        type="button"
                        onClick={() => void handleResumeScan(b.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
                        style={{
                          backgroundColor: 'var(--accent-maybe-soft)',
                          color: 'var(--accent-maybe)',
                        }}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Resume Scan
                      </button>
                    ) : (
                      <button
                        id={`resume-batch-${b.id}`}
                        type="button"
                        onClick={() => void onBatchReady(b.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
                        style={{
                          backgroundColor: 'var(--accent-terra-soft)',
                          color: 'var(--accent-terra)',
                        }}
                      >
                        Resume Session
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* SAVED SEARCHES (All past & pinned folder/filter searches saved automatically!) */}
      {savedSearches.length > 0 && (
        <section aria-labelledby="saved-searches-heading">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Bookmark className="h-4 w-4" style={{ color: 'var(--accent-terra)' }} />
              <h2
                id="saved-searches-heading"
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Saved Searches & Folder Presets
              </h2>
            </div>
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              Every folder & filter search is saved automatically
            </span>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {savedSearches.map((s) => (
              <div
                key={s.id}
                className="rounded-xl p-3.5 flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: s.is_pinned
                    ? '1px solid var(--accent-terra)'
                    : '1px solid var(--border-hairline)',
                }}
              >
                <button
                  type="button"
                  onClick={() => applySavedSearch(s)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                  title="Click to load folders & filters into the form below"
                >
                  <div className="text-xs font-semibold truncate">{s.label}</div>
                  <div className="font-tech text-[11px] truncate mt-0.5" style={{ color: 'var(--ink-muted)' }}>
                    {presetLabelMap[s.preset_id] ?? s.preset_id}
                    {s.folder_filter ? ` · filter:${s.folder_filter}` : ''}
                    {s.date_from || s.date_to ? ` · ${s.date_from || '…'}→${s.date_to || '…'}` : ''}
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleTogglePinSearch(s)}
                    title={s.is_pinned ? 'Unpin saved search' : 'Pin saved search to top'}
                    aria-label={s.is_pinned ? 'Unpin saved search' : 'Pin saved search'}
                    className="rounded-md p-1.5 cursor-pointer"
                    style={{
                      color: s.is_pinned ? 'var(--accent-terra)' : 'var(--ink-muted)',
                    }}
                  >
                    {s.is_pinned ? (
                      <BookmarkCheck className="h-3.5 w-3.5" />
                    ) : (
                      <Bookmark className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void launchScan(s)}
                    disabled={activeScan?.scan_status === 'scanning'}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                    style={{
                      backgroundColor: 'var(--bg-mat)',
                      color: 'var(--ink-primary)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    Scan
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteSearch(s)}
                    aria-label={`Delete saved search ${s.label}`}
                    className="rounded-md p-1 opacity-60 hover:opacity-100 cursor-pointer"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* NEW PRINT BATCH FORM */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void launchScan()
        }}
        className="photo-mat rounded-2xl p-5 sm:p-7 space-y-7"
        style={{ backgroundColor: 'var(--bg-surface)' }}
      >
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b pb-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <h2 className="font-editorial text-2xl font-normal">Start a New Print Batch</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
              Supports JPEG, HEIC, PNG, TIFF, and Camera RAW (ARW, NEF, DNG, CR2/CR3, RAF) — RAW+JPEG pairs merge as one photo.
            </p>
          </div>
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--bg-mat)',
              color: 'var(--ink-secondary)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <Lock className="h-3 w-3" />
            Read-Only on Originals
          </span>
        </div>

        {/* 1. Source Folders */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="manual-folder-input" className="text-sm font-semibold">
              1. Photo Folders to Sort
            </label>
            <div className="flex items-center gap-2">
              {config.paths.has_sample_photos && !folders.includes(config.paths.sample_photos_dir) && (
                <button
                  id="use-sample-photos-btn"
                  type="button"
                  onClick={() => addFolder(config.paths.sample_photos_dir)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-mat)',
                    border: '1px solid var(--border-hairline)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent-terra)' }} />
                  Add Sample Roll
                </button>
              )}
              <button
                id="open-folder-browser-btn"
                type="button"
                onClick={() => setBrowserOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-terra-soft)',
                  color: 'var(--accent-terra)',
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                Browse Folders…
              </button>
            </div>
          </div>

          {folders.length > 0 && (
            <ul className="space-y-1.5">
              {folders.map((folder) => (
                <li
                  key={folder}
                  className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-mat)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <span className="font-tech truncate">{folder}</span>
                  <button
                    type="button"
                    onClick={() => removeFolder(folder)}
                    aria-label={`Remove folder ${folder}`}
                    className="rounded p-1 hover:opacity-80 cursor-pointer"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex gap-2">
            <input
              id="manual-folder-input"
              type="text"
              value={manualFolder}
              onChange={(e) => setManualFolder(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && manualFolder.trim()) {
                  e.preventDefault()
                  addFolder(manualFolder)
                }
              }}
              placeholder="Or paste a folder path (e.g. D:\Photos\2026_Summer)…"
              className="flex-1 rounded-lg px-3 py-2 text-xs font-tech focus:outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            />
            {manualFolder.trim() && (
              <button
                type="button"
                onClick={() => addFolder(manualFolder)}
                className="rounded-lg px-3 py-2 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-mat)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                Add Path
              </button>
            )}
          </div>
        </div>

        {/* 2. Print Format / Aspect Ratio */}
        <div className="space-y-3">
          <div className="text-sm font-semibold">2. Print Size & Aspect Ratio</div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {config.print_presets.map((preset) => {
              const selected = presetId === preset.id
              const ratio = preset.width_in / Math.max(1, preset.height_in)
              const boxW = ratio >= 1 ? 34 : Math.round(34 * ratio)
              const boxH = ratio >= 1 ? Math.round(34 / ratio) : 34
              return (
                <button
                  key={preset.id}
                  id={`preset-btn-${preset.id}`}
                  type="button"
                  onClick={() => setPresetId(preset.id)}
                  className="flex flex-col items-start justify-between rounded-xl p-3 text-left transition-all cursor-pointer"
                  style={{
                    backgroundColor: selected ? 'var(--accent-terra-soft)' : 'var(--bg-canvas)',
                    border: selected
                      ? '1.5px solid var(--accent-terra)'
                      : '1px solid var(--border-hairline)',
                  }}
                >
                  <div className="h-10 flex items-center">
                    <div
                      style={{
                        width: `${boxW}px`,
                        height: `${boxH}px`,
                        border: `1.5px solid ${selected ? 'var(--accent-terra)' : 'var(--ink-muted)'}`,
                        backgroundColor: selected ? 'var(--bg-surface)' : 'var(--bg-mat)',
                        borderRadius: '2px',
                      }}
                    />
                  </div>
                  <div className="mt-2">
                    <div className="text-sm font-semibold">{preset.label}</div>
                    <div className="text-[11px] leading-snug mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
                      {preset.subtitle}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* 3. Target Print Count & Optional Title */}
        <div className="grid sm:grid-cols-2 gap-5">
          <div className="space-y-2">
            <div className="text-sm font-semibold">3. Target Basket Size</div>
            <div className="flex flex-wrap gap-2">
              {config.target_count_presets.map((cnt) => {
                const key = cnt === null ? 'unlimited' : String(cnt)
                const active = targetCount === cnt
                return (
                  <button
                    key={key}
                    id={`target-count-${key}`}
                    type="button"
                    onClick={() => setTargetCount(cnt)}
                    className="rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--accent-terra)' : 'var(--bg-canvas)',
                      color: active ? '#ffffff' : 'var(--ink-primary)',
                      border: active
                        ? '1px solid var(--accent-terra)'
                        : '1px solid var(--border-hairline)',
                    }}
                  >
                    {cnt === null ? 'No limit' : `${cnt} prints`}
                  </button>
                )
              })}
            </div>
            <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              A finite goal keeps sorting calm and decisive. You can adjust it anytime.
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="batch-name-input" className="text-sm font-semibold block">
              Batch / Search Label{' '}
              <span className="font-normal text-xs" style={{ color: 'var(--ink-muted)' }}>
                (optional)
              </span>
            </label>
            <input
              id="batch-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Auto-named from dates if left blank…"
              className="w-full rounded-lg px-3 py-2 text-sm focus:outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            />
          </div>
        </div>

        {/* Optional Date / Folder / GPS Filters */}
        <div className="pt-1">
          <button
            id="toggle-filters-btn"
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
            style={{ color: 'var(--ink-secondary)' }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {showFilters ? 'Hide date & subfolder filters' : 'Filter by date range or subfolder…'}
          </button>

          {showFilters && (
            <div
              className="mt-3 grid sm:grid-cols-3 gap-3 rounded-xl p-4"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-hairline)',
              }}
            >
              <div>
                <label
                  htmlFor="filter-date-from"
                  className="flex items-center gap-1 text-xs font-medium mb-1"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  <Calendar className="h-3 w-3" />
                  From Date
                </label>
                <input
                  id="filter-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full rounded-lg px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor="filter-date-to"
                  className="flex items-center gap-1 text-xs font-medium mb-1"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  <Calendar className="h-3 w-3" />
                  To Date
                </label>
                <input
                  id="filter-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-lg px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor="filter-subfolder"
                  className="text-xs font-medium block mb-1"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Subfolder Contains
                </label>
                <input
                  id="filter-subfolder"
                  type="text"
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                  placeholder="e.g. Cornwall or 2026-07"
                  className="w-full rounded-lg px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                  }}
                />
              </div>

              <div className="sm:col-span-3 pt-1">
                <label
                  className="inline-flex items-center gap-2 text-xs cursor-pointer"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  <input
                    type="checkbox"
                    checked={useGpsGrouping}
                    onChange={(e) => setUseGpsGrouping(e.target.checked)}
                  />
                  Use EXIF GPS distance jumps (25 km+) alongside time gaps when grouping Moments
                </label>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 text-xs font-medium"
            style={{ backgroundColor: 'var(--accent-warn-soft)', color: 'var(--accent-warn)' }}
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex items-center gap-2">
            <button
              id="save-search-preset-btn"
              type="button"
              onClick={() => void handleSaveSearchExplicit()}
              className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-mat)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-primary)',
              }}
            >
              <Bookmark className="h-3.5 w-3.5" style={{ color: 'var(--accent-terra)' }} />
              Save Search Preset
            </button>
            {justSavedSearchMsg && (
              <span className="text-xs font-medium" style={{ color: 'var(--accent-print)' }}>
                {justSavedSearchMsg}
              </span>
            )}
          </div>

          <button
            id="start-batch-submit-btn"
            type="submit"
            disabled={activeScan?.scan_status === 'scanning' || scanActionBusy}
            className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-95 disabled:opacity-50 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-terra)',
              color: '#ffffff',
            }}
          >
            Scan & Open on Worktable
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </form>

      <FolderBrowserDialog
        open={browserOpen}
        initialPath={folders[folders.length - 1] ?? config.paths.sample_photos_dir}
        title="Add a Photo Folder (Read-Only)"
        onSelect={(selected) => addFolder(selected)}
        onClose={() => setBrowserOpen(false)}
      />
    </div>
  )
}
