# Architecture & Safety Design

## 1. Strictly Read-Only Guarantee on Source Folders

Memory Machine treats your original photo directories as immutable archives:

1. **Read-Only File Descriptors**: Every image analysis pass opens source files exclusively for reading (`open(path, "rb")`, `Image.open(path)`, or `rawpy.imread(str(path))`). No write, rename, move, or EXIF-modification call ever targets a source path.
2. **Isolated Local Cache**: Oriented sRGB preview JPEGs (`1600px` max edge) and grid thumbnails (`520px` max edge) are stored under `data/cache/previews/` and `data/cache/thumbs/`, keyed by `sha256(canonical_path | mtime_ns | byte_size)`.
3. **Export Path Guard (`verify_export_dir_safe`)**: Before creating any export file, `backend/app/exporter.py` resolves `os.path.commonpath` against every source folder in the batch and aborts with HTTP `400` if the chosen destination folder equals or sits inside any source directory.
4. **Automated Verification**: `backend/tests/test_engine.py` snapshots the SHA-256 content hash and nanosecond `st_mtime_ns` of every file in `sample_photos/` before and after scanning, triaging, cropping, and exporting, asserting zero byte or timestamp changes.

---

## 2. Photo Analysis Pipeline (`backend/app/imaging.py`)

- **Format Decoding**:
  - Standard formats (`JPEG`, `PNG`, `TIFF`, `WebP`) via **Pillow**.
  - Apple `HEIC` / `HEIF` via **pillow-heif** opener registration.
  - Camera RAW (`ARW`, `NEF`, `DNG`, `CR2`, `CR3`, `RAF`, `ORF`, `RW2`, `PEF`) via **rawpy**: extracts full-size embedded JPEG previews (`extract_thumb()`) when `>= 640px` while reading true sensor dimensions from `raw.sizes` for accurate print DPI calculations, falling back to `raw.postprocess(use_camera_wb=True)` for full demosaiced export or embedded-less RAWs.
- **Color & Orientation Normalization**:
  - Applies `ImageOps.exif_transpose` so rotated portrait shots report true upright dimensions.
  - Converts Display P3 / AdobeRGB embedded ICC profiles to standard **sRGB** via `ImageCms.profileToProfile` and embeds a clean sRGB ICC profile on export.
- **Metadata Extraction**:
  - Primary read-only EXIF extraction via **ExifRead** (`DateTimeOriginal`, camera Make/Model, focal length, aperture, and rational DMS → signed decimal GPS coordinates), with Pillow `getexif()`, optional `exiftool -j`, and filesystem `mtime` fallbacks.
- **Perceptual Hashing & Sharpness**:
  - Computes both `phash` (DCT perceptual hash) and `dhash` (difference gradient hash) via **ImageHash**.
  - Computes resolution-normalized sharpness via the variance of a 2D discrete Laplacian kernel (`numpy`) over a luminance buffer scaled to `<= 900px` long edge, making blur detection consistent across 12 MP phone shots and 100 MP medium-format sensors.

---

## 3. Curation & Resumable Scanner (`curation.py` & `scanner.py`)

1. **RAW + JPEG Pairing**: Files sharing `(canonical_directory, lowercase_stem)` with both a RAW extension and a raster/HEIF extension merge into a single logical photo (`is_raw_jpeg_pair = 1`), retaining pointers to both `jpeg_path` and `raw_path`.
2. **Resumable Background Scan Queue**:
   - `start_async_batch_scan` discovers logical photo items, stores the pending queue in `batches.scan_pending_json`, and runs a daemon worker updating `scan_current_file` and `scan_processed_files` on every file.
   - `pause_batch_scan` flips a thread-safe signal so the worker commits remaining pending items to SQLite (`scan_status = 'paused'`). On server startup (`init_db`), any interrupted `'scanning'` batch automatically transitions to `'paused'` for lossless resume.
   - `stop_batch_scan(keep_partial=True)` clusters whatever items have already been analyzed so you can immediately triage partial scans.
3. **Chronological & GPS Moment Clustering**:
   - Sorts logical photos by `captured_ts` and starts a new **Moment** whenever consecutive shots are separated by `> moment_gap_hours` (`3.5h`) or Haversine GPS distance `> gps_split_distance_km` (`25 km`).
4. **Burst & Near-Duplicate Stacking**:
   - Within each Moment, groups frames within `60s` having `min(hamming(phash), hamming(dhash)) <= 11` (or within `900s` having Hamming distance `<= 5`) into a shared `stack_id`, promoting the frame with highest `sharpness * (1 + 0.12 * log2(MP + 1))` to `is_stack_primary = 1`.

---

## 4. SQLite Persistence Schema (`backend/app/db.py`)

Running in `WAL` (Write-Ahead Logging) mode at `data/memory_machine.db`:

- **`file_cache`**: Global immutable-file cache (`cache_key` → dimensions, EXIF/GPS, `phash`, `dhash`, `sharpness`, cached preview/thumb paths). Re-scanning unchanged folders is near-instantaneous.
- **`saved_searches`**: Stores all folder/date/filter search presets (`signature`, `label`, `is_pinned`, `run_count`, `last_used_at`).
- **`app_state`**: Key-value JSON table persisting workspace state (`active_batch_id`, `draft_setup` form fields, `saved_quick_queries` filter chips, `triage_show_crop`, `basket_tab`, `basket_group_by`).
- **`batches`**, **`moments`**, **`photos`**: Full session curation state including per-photo `status`, `basket_order`, `caption`, `crop_x`, `crop_y`, `crop_zoom`, `preset_override`, and `is_favorite`.
- **`decision_history`**: Persistent LIFO undo stack per batch enabling `U` / `Ctrl+Z` across restarts.
