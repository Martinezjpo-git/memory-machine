# Memory Machine

A quiet, 100% local personal worktable for turning a messy photo backlog into a curated, print-ready set of images—without uploading anything to the cloud or touching your original files.

Most photo tools organize files forever without ever getting them onto paper. **Memory Machine** guides you through a calm, finite sitting:

**Pick a folder → Auto-group moments & stack burst duplicates → Sort into a Print Basket → Check crops & DPI → Export a clean, print-ready folder and PDF contact sheet.**

---

## Highlights

- **100% Offline & Strictly Read-Only on Originals**: Source folders are opened strictly read-only. Memory Machine never moves, renames, overwrites, or deletes your original photos, and refuses to export inside your source photo folders.
- **Saves All Searches & Full Session State**:
  - Every folder and filter search you run (or save explicitly) is preserved in local SQLite (`Saved Searches & Folder Presets`) so you can pin, reload, or re-scan in one click.
  - Quick-filter text searches inside Triage and Basket can also be saved as reusable filter chips.
  - Your active batch, stage, current photo cursor, undo stack, crop positions, aspect overrides, and captions auto-save continuously—close the window anytime and resume right where you left off.
- **Live Resumable File Scanner**:
  - Displays the **exact file currently being scanned** in real time alongside progress and SQLite cache hits.
  - **Pause** and **Resume** large scans anytime (even across app or computer restarts).
  - **Stop & Sort** lets you stop a scan early and immediately curate the photos scanned so far.
- **RAW + JPEG Pairing & Broad Format Support**:
  - Supports **JPEG, HEIC/HEIF, PNG, TIFF, WebP**, and camera **RAW** files (**ARW, NEF, DNG, CR2, CR3, RAF, ORF, RW2, PEF**) via `Pillow`, `pillow-heif`, and `rawpy`.
  - Automatically pairs `RAW + JPEG` files sharing a filename stem in the same folder as **one logical photo**.
- **Automatic Moment Grouping & Duplicate Stacking**:
  - Clusters photos chronologically into **Moments / Days / Trips** using EXIF capture timestamps and optional EXIF GPS distance jumps (`25 km+`).
  - Uses perceptual hashing (`phash` + `dhash`) and timestamp proximity to stack burst shots and near-duplicates, automatically floating the sharpest frame to the front.
- **Distraction-Free Triage & Synchronized Loupe (`C`)**:
  - Zero-lag flipping (preloads the next 8 high-res previews and thumbnails in browser memory).
  - Keyboard shortcuts, click controls, and touch/pointer swipe gestures.
  - Side-by-side comparison modal (`C`) with **synchronized zoom (`1×–4×`) and synchronized pan** across burst stacks or neighboring shots.
  - Gentle, honest print badges—only warnings that matter: `"Low res for 8 × 10″"`, `"Likely blurry"`, or `"Heavy crop needed"`.
- **Print Basket, Visual Crop Check & Story Gap Timeline**:
  - Drag directly inside any photo card to reposition the exact print crop window, or override the print aspect ratio per photo.
  - Drag cards (or use arrow controls) to sequence your album order, or view grouped by Moment.
  - **Story Gap Check** bar highlights which months/trips have prints in your basket versus months you skipped.
- **Archival Print-Ready Export**:
  - Sequential filenames (`001_YYYY-MM-DD_Event.jpg`) preserving your exact sequence.
  - Color-managed **sRGB** JPEGs (`92–95%` quality, 4:4:4 chroma, auto-oriented, cropped to confirmed aspect ratio, **300 DPI** metadata).
  - Printable **PDF Contact Sheet** (`Contact_Sheet.pdf`) with thumbnails, sequence numbers, dates, DPI readouts, and your personal memory notes/captions.
  - Companion **CSV Print Manifest** (`Print_Manifest.csv`), **Favorites Archive** (`Archive_Favorites.json`), and **JSON Session Backup** (`Project_Backup.json`).

---

## Quick Start

### Prerequisites
- **Python 3.10+**
- **Node.js 20+** (used once on first launch to build the local frontend bundle)

### Windows (One Command)
Double-click **`start_windows.bat`** (or run it from Command Prompt / PowerShell):

```bat
start_windows.bat
```

On first run, `start_windows.bat` automatically:
1. Creates an isolated `.venv` virtual environment and installs `backend/requirements.txt`.
2. Generates a small sample EXIF camera roll in `sample_photos/` if none exists yet (optional demo).
3. Builds the React + TypeScript + Tailwind UI bundle into `frontend/dist/`.
4. Starts the local server at `http://127.0.0.1:8000` and opens it in your default browser.

### macOS & Linux
```bash
./start.sh
```

---

## Keyboard Shortcuts

| Shortcut | Action in Triage View |
| --- | --- |
| `P` / `→` / Swipe Right | **Add to Print Basket** |
| `M` / `↑` / Swipe Up | **Maybe / Shortlist** |
| `S` / `←` / Swipe Left | **Skip** |
| `C` | **Compare** burst stack or nearby frames side-by-side (synchronized zoom & pan) |
| `F` | Toggle **Full-Screen** view |
| `U` / `Ctrl+Z` / `Cmd+Z` | **Undo** last decision (persisted across restarts) |
| `L` | Toggle personal **Favorite** |
| `[` / `]` | Step to previous / next frame without changing its decision |

---

## Project Structure

```text
memory-machine/
├── start_windows.bat              # One-command Windows startup script
├── start.sh                       # One-command macOS / Linux startup script
├── config/
│   └── print_presets.json         # Print sizes, aspect ratios, DPI & blur thresholds, extensions
├── backend/
│   ├── requirements.txt           # Python dependencies
│   ├── app/
│   │   ├── main.py                # FastAPI endpoints & static UI server
│   │   ├── config.py              # Config loader & local runtime directories
│   │   ├── db.py                  # SQLite WAL schema & automatic schema migrations
│   │   ├── imaging.py             # Read-only RAW/HEIC/JPEG loader, EXIF/GPS, Laplacian blur, sRGB
│   │   ├── curation.py            # RAW+JPEG pairing, Moment clustering, perceptual duplicate stacking
│   │   ├── scanner.py             # Resumable background scanner (Pause / Resume / Stop) & app_state
│   │   └── exporter.py            # 300-DPI sRGB JPEG export, PDF Contact Sheet, CSV & JSON backup
│   └── tests/
│       └── test_engine.py         # Automated pytest suite verifying read-only integrity & workflows
├── frontend/
│   ├── index.html                 # Zero-FOUC color-scheme setup & editorial fonts
│   └── src/
│       ├── index.css              # Warm cotton-paper light & #121212 matte charcoal darkroom tokens
│       ├── App.tsx                # 5-stage session state shell & auto-resume
│       ├── api.ts                 # Typed local REST client
│       ├── types.ts               # Shared TypeScript data models
│       └── components/
│           ├── SetupView.tsx      # Saved searches, live Pause/Resume/Stop scanner & batch setup
│           ├── TriageView.tsx     # Preloaded single-card darkroom sorting & memory notes
│           ├── CompareDialog.tsx  # Native modal side-by-side loupe with synchronized zoom & pan
│           ├── BasketView.tsx     # Story Gap timeline, drag-to-crop check & sequence ordering
│           ├── ExportView.tsx     # Print-ready export & PDF Contact Sheet preview/download
│           ├── FolderBrowserDialog.tsx # Read-only local drive & folder browser
│           └── ThemeToggle.tsx    # System-aware Paper Light / Darkroom theme switch
├── scripts/
│   └── generate_demo_backlog.py   # Generates an EXIF-tagged multi-month sample camera roll
└── docs/
    ├── USER_GUIDE.md              # Step-by-step personal curation workflow & tips
    └── ARCHITECTURE.md            # Technical design, SQLite schema, and read-only safety guarantees
```

---

## Configuration (`config/print_presets.json`)

All print presets, quality thresholds, clustering parameters, and file extensions live in [`config/print_presets.json`](config/print_presets.json):

- **`print_presets`**: Define `width_in`, `height_in`, `aspect_ratio`, `auto_rotate_to_photo`, `recommended_dpi` (default `300`), and `min_safe_dpi` (triggers the gentle `"Low res for ..."` badge when effective print DPI drops below this threshold).
- **`clustering`**:
  - `moment_gap_hours` (`3.5` hours default): Time gap between shots that starts a new Moment.
  - `gps_split_distance_km` (`25.0` km default): Distance jump that starts a new Moment when GPS grouping is enabled.
  - `burst_window_seconds` (`60`s) & `burst_hamming_threshold` (`11`): Perceptual hash distance threshold for grouping burst shots.
- **`quality_thresholds`**:
  - `blur_laplacian_min` (`65.0`): Resolution-normalized Laplacian variance below which `"Likely blurry"` appears.
  - `heavy_crop_area_loss_ratio` (`0.22`): Fraction of sensor area trimmed to fit the target aspect ratio above which `"Heavy crop needed"` appears.

---

## Running Tests & Development Mode

Run the automated backend verification suite (which verifies byte-for-byte SHA-256 and `mtime` read-only integrity on source photos, RAW+JPEG pairing, duplicate stacking, live scan Pause/Resume/Stop, and 300-DPI sRGB + PDF export):

```bash
.venv/bin/pytest -v
```

To run the backend and Vite hot-reload frontend separately during UI tweaking:

```bash
# Terminal 1 — FastAPI on http://127.0.0.1:8000
.venv/bin/uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8000

# Terminal 2 — Vite dev server on http://127.0.0.1:5173 (proxies /api to :8000)
cd frontend && npm run dev
```

Further details live in [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
