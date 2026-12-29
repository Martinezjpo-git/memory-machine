export type PhotoStatus = 'unreviewed' | 'print' | 'maybe' | 'skip'
export type WorkflowStage = 'setup' | 'triage' | 'basket' | 'export'
export type ScanStatus = 'discovering' | 'scanning' | 'paused' | 'stopped' | 'completed' | 'error' | 'discarded'

export interface PrintPreset {
  id: string
  label: string
  subtitle: string
  width_in: number
  height_in: number
  aspect_ratio: number | null
  auto_rotate_to_photo: boolean
  recommended_dpi: number
  min_safe_dpi: number
}

export interface AppConfig {
  app_name: string
  version: string
  print_presets: PrintPreset[]
  target_count_presets: (number | null)[]
  supported_extensions: {
    standard: string[]
    heif: string[]
    raw: string[]
  }
  export_defaults: {
    jpeg_quality: number
    dpi: number
    color_profile: string
    apply_confirmed_crop: boolean
    generate_contact_sheet_pdf: boolean
    generate_csv_manifest: boolean
    generate_project_backup_json: boolean
  }
  paths: {
    project_root: string
    sample_photos_dir: string
    has_sample_photos: boolean
    default_exports_dir: string
    home_dir: string
  }
}

export interface SavedSearch {
  id: string
  label: string
  source_folders: string[]
  preset_id: string
  target_count: number | null
  date_from: string | null
  date_to: string | null
  folder_filter: string | null
  use_gps_grouping: boolean
  is_pinned: boolean
  run_count: number
  last_used_at: string
  created_at: string
}

export interface ScanProgress {
  batch_id: string
  name: string
  scan_status: ScanStatus
  total_files: number
  processed_files: number
  cached_hits: number
  matched_photos_so_far: number
  current_file: string
  percent: number
  error: string | null
  updated_at?: string
  kept_partial?: boolean
}

export interface PersistedAppState {
  active_batch_id?: string | null
  last_scanning_batch_id?: string | null
  draft_setup?: {
    name: string
    folders: string[]
    presetId: string
    targetCount: number | null
    dateFrom: string
    dateTo: string
    folderFilter: string
    useGpsGrouping: boolean
  }
  saved_quick_queries?: string[]
  triage_show_crop?: boolean
  basket_tab?: 'print' | 'maybe' | 'favorites'
  basket_group_by?: 'sequence' | 'moments'
  [key: string]: unknown
}

export interface BatchSummary {
  id: string
  name: string
  source_folders: string[]
  preset_id: string
  target_count: number | null
  current_stage: WorkflowStage
  scan_status: ScanStatus
  scan_total_files: number
  scan_processed_files: number
  scan_current_file: string
  total_photos: number
  triage_cards: number
  print_count: number
  reviewed_count: number
  last_export_dir: string | null
  updated_at: string
  created_at: string
}

export interface PhotoBadge {
  kind: 'low_res' | 'blur' | 'heavy_crop'
  severity: 'warn' | 'info'
  label: string
  detail: string
}

export interface CropMetrics {
  preset_id: string
  preset_label: string
  target_width_in: number
  target_height_in: number
  target_aspect: number
  crop_px: {
    left: number
    top: number
    right: number
    bottom: number
    width: number
    height: number
  }
  crop_norm: {
    x: number
    y: number
    w: number
    h: number
    center_x: number
    center_y: number
  }
  effective_dpi: number
  recommended_dpi: number
  min_safe_dpi: number
  area_trimmed_pct: number
  heavy_crop_needed: boolean
  low_res: boolean
}

export interface PhotoItem {
  id: string
  batch_id: string
  moment_id: string
  stack_id: string
  is_stack_primary: boolean
  stack_size: number
  stem: string
  display_filename: string
  folder_name: string
  folder_path: string
  is_raw_jpeg_pair: boolean
  has_raw: boolean
  width: number
  height: number
  megapixels: number
  orientation: 'landscape' | 'portrait' | 'square'
  captured_at: string
  captured_ts: number
  camera_summary: string | null
  gps_lat: number | null
  gps_lon: number | null
  sharpness: number
  status: PhotoStatus
  basket_order: number | null
  caption: string
  crop_x: number
  crop_y: number
  crop_zoom: number
  preset_override: string | null
  effective_preset_id: string
  is_favorite: boolean
  thumb_url: string
  preview_url: string
  crop_metrics: CropMetrics
  badges: PhotoBadge[]
}

export interface MomentInfo {
  id: string
  seq_index: number
  title: string
  subtitle: string
  date_label: string
  month_key: string
  start_ts: number
  end_ts: number
  gps_center_lat: number | null
  gps_center_lon: number | null
  total_files: number
  triage_cards: number
  hidden_duplicates: number
  reviewed_cards: number
  print_count: number
  maybe_count: number
}

export interface StoryMonth {
  month_key: string
  label: string
  total_moments: number
  covered_moments: number
  total_photos: number
  print_count: number
  maybe_count: number
}

export interface BatchState {
  batch: {
    id: string
    name: string
    source_folders: string[]
    preset_id: string
    target_count: number | null
    date_from: string | null
    date_to: string | null
    folder_filter: string | null
    use_gps_grouping: boolean
    current_stage: WorkflowStage
    current_cursor_photo_id: string | null
    last_export_dir: string | null
    scan_status: ScanStatus
    scan_total_files: number
    scan_processed_files: number
    scan_cached_hits: number
    scan_current_file: string
    scan_error: string | null
    created_at: string
    updated_at: string
    undo_available: boolean
  }
  stats: {
    total_logical_photos: number
    raw_jpeg_pairs: number
    total_triage_cards: number
    duplicates_stacked: number
    print_count: number
    maybe_count: number
    skip_count: number
    unreviewed_count: number
    favorite_count: number
    moments_count: number
  }
  moments: MomentInfo[]
  story_timeline: StoryMonth[]
  triage_order: string[]
  basket_order: string[]
  photos: PhotoItem[]
}

export interface DirectoryBrowseResponse {
  current_path: string
  parent_path: string | null
  direct_photo_count: number
  roots: { label: string; path: string }[]
  directories: { name: string; path: string; direct_photos: number }[]
}

export interface ExportResultItem {
  sequence: number
  seq_str: string
  photo_id: string
  export_filename: string
  exported_path: string
  captured_at: string
  captured_date: string
  moment_title: string
  preset_id: string
  preset_label: string
  effective_dpi: number
  output_width: number
  output_height: number
  caption: string
  is_favorite: boolean
  original_primary_path: string
  original_raw_path: string
}

export interface ExportResponse {
  export_dir: string
  exported_count: number
  jpeg_quality: number
  dpi: number
  color_space: string
  artifacts: {
    prints_folder: string
    contact_sheet_pdf?: string
    csv_manifest?: string
    favorites_archive_json?: string
    project_backup_json?: string
  }
  items: ExportResultItem[]
}
