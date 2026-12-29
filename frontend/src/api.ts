import type {
  AppConfig,
  BatchState,
  BatchSummary,
  DirectoryBrowseResponse,
  ExportResponse,
  PersistedAppState,
  PhotoItem,
  PhotoStatus,
  SavedSearch,
  ScanProgress,
  WorkflowStage,
} from './types'

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const errBody = await res.json()
      if (errBody?.detail) detail = String(errBody.detail)
    } catch {
      // ignore JSON parse failure
    }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

export const api = {
  getConfig: () => requestJson<AppConfig>('/api/config'),

  getAppState: () => requestJson<{ state: PersistedAppState }>('/api/app-state'),

  patchAppState: (updates: Partial<PersistedAppState>) =>
    requestJson<{ state: PersistedAppState }>('/api/app-state', {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }),

  listSavedSearches: () => requestJson<{ searches: SavedSearch[] }>('/api/saved-searches'),

  saveSearch: (payload: {
    label?: string | null
    source_folders: string[]
    preset_id: string
    target_count: number | null
    date_from?: string | null
    date_to?: string | null
    folder_filter?: string | null
    use_gps_grouping: boolean
  }) =>
    requestJson<{ search: SavedSearch; searches: SavedSearch[] }>('/api/saved-searches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSavedSearch: (searchId: string, payload: { label?: string; is_pinned?: boolean }) =>
    requestJson<{ search: SavedSearch; searches: SavedSearch[] }>(`/api/saved-searches/${searchId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSavedSearch: (searchId: string) =>
    requestJson<{ deleted: string; searches: SavedSearch[] }>(`/api/saved-searches/${searchId}`, {
      method: 'DELETE',
    }),

  browseFs: (path?: string) =>
    requestJson<DirectoryBrowseResponse>(
      path ? `/api/fs/browse?path=${encodeURIComponent(path)}` : '/api/fs/browse',
    ),

  listBatches: () => requestJson<{ batches: BatchSummary[] }>('/api/batches'),

  startBatchScan: (payload: {
    name: string
    source_folders: string[]
    preset_id: string
    target_count: number | null
    date_from?: string | null
    date_to?: string | null
    folder_filter?: string | null
    use_gps_grouping: boolean
    pace_ms?: number
  }) =>
    requestJson<{ scan: ScanProgress; saved_search: SavedSearch }>('/api/batches/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getBatchScan: (batchId: string) => requestJson<ScanProgress>(`/api/batches/${batchId}/scan`),

  pauseBatchScan: (batchId: string) =>
    requestJson<ScanProgress>(`/api/batches/${batchId}/scan/pause`, {
      method: 'POST',
    }),

  resumeBatchScan: (batchId: string) =>
    requestJson<ScanProgress>(`/api/batches/${batchId}/scan/resume`, {
      method: 'POST',
    }),

  stopBatchScan: (batchId: string, keepPartial: boolean) =>
    requestJson<ScanProgress>(`/api/batches/${batchId}/scan/stop`, {
      method: 'POST',
      body: JSON.stringify({ keep_partial: keepPartial }),
    }),

  getBatch: (batchId: string) => requestJson<BatchState>(`/api/batches/${batchId}`),

  updateBatch: (
    batchId: string,
    payload: {
      name?: string
      preset_id?: string
      target_count?: number | null
      clear_target_count?: boolean
      current_stage?: WorkflowStage
      current_cursor_photo_id?: string
    },
  ) =>
    requestJson<BatchState>(`/api/batches/${batchId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteBatch: (batchId: string) =>
    requestJson<{ deleted: string }>(`/api/batches/${batchId}`, {
      method: 'DELETE',
    }),

  decidePhoto: (
    batchId: string,
    payload: {
      photo_id: string
      status: PhotoStatus
      next_cursor_photo_id?: string | null
    },
  ) =>
    requestJson<{
      photo: PhotoItem
      cursor_photo_id: string
      undo_available: boolean
    }>(`/api/batches/${batchId}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  undoDecision: (batchId: string) =>
    requestJson<{
      photo: PhotoItem
      cursor_photo_id: string
      undo_available: boolean
    }>(`/api/batches/${batchId}/undo`, {
      method: 'POST',
    }),

  promoteFrame: (batchId: string, photoId: string, alsoAddToPrint: boolean) =>
    requestJson<BatchState>(`/api/batches/${batchId}/promote-frame`, {
      method: 'POST',
      body: JSON.stringify({
        photo_id: photoId,
        also_add_to_print: alsoAddToPrint,
      }),
    }),

  updatePhoto: (
    photoId: string,
    payload: {
      caption?: string
      crop_x?: number
      crop_y?: number
      crop_zoom?: number
      preset_override?: string
      is_favorite?: boolean
      status?: PhotoStatus
    },
  ) =>
    requestJson<{ photo: PhotoItem }>(`/api/photos/${photoId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  reorderBasket: (batchId: string, photoIds: string[]) =>
    requestJson<{ basket_order: string[] }>(`/api/batches/${batchId}/reorder-basket`, {
      method: 'POST',
      body: JSON.stringify({ photo_ids: photoIds }),
    }),

  exportBatch: (
    batchId: string,
    payload: {
      output_dir?: string | null
      jpeg_quality: number
      apply_crop: boolean
      include_contact_sheet: boolean
      include_csv_manifest: boolean
      include_project_backup: boolean
      include_favorites_archive: boolean
    },
  ) =>
    requestJson<ExportResponse>(`/api/batches/${batchId}/export`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
}
