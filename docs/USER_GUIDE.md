# Personal User Guide

Memory Machine is built for calm, finite photo-printing sessions at your own desk. You don't need to import your library into a proprietary catalog or commit to organizing every photo you've ever taken—just pick a folder or date range, pull out the frames worth printing, check their crops, and export.

---

## 1. Setting Up a Print Batch & Managing Searches

1. **Choose Source Folders**:
   - Click **Browse Folders…** to navigate your local drives in read-only mode (each folder shows how many supported photo files sit inside it), or paste any path directly.
   - You can combine multiple folders into a single Print Batch (for example, photos from your camera SD card dump plus a folder of phone photos from the same trip).
2. **Pick a Print Format & Target Count**:
   - Choose `4 × 6″`, `5 × 7″`, `8 × 10″`, `8 × 8″ Square`, or `Photobook Spread (16 × 10″)`.
   - Choose a finite target like `24`, `50`, or `100` prints (or `No limit`). Having a rough target number turns sorting from an endless chore into an easy game of keeping only what earns a spot.
3. **Optional Filters & Saved Searches**:
   - Expand **Filter by date range or subfolder…** to narrow a multi-year archive down to a single weekend, season, or subfolder keyword.
   - Every scan automatically saves your search under **Saved Searches & Folder Presets**, and you can also click **Save Search Preset** or click the bookmark icon on any saved search to pin your favorite folder setups to the top.

---

## 2. Live Scanning (Pause, Resume & Stop)

When you click **Scan & Open on Worktable**:
- The **Live Scanner Panel** shows the **exact filename currently being scanned**, total progress, and how many unchanged files were loaded instantaneously from the local SQLite file cache.
- **Pause**: Pauses scanning cleanly right after the current file. Your remaining scan queue is saved to SQLite—even if you close the browser or shut down your computer, you can click **Resume Scan** next time and continue from the exact file where it paused.
- **Stop & Sort**: If you're scanning a huge folder and already have enough photos scanned to start working, click **Stop & Sort** to immediately cluster the photos scanned so far into Moments and begin sorting.
- **Stop & Cancel**: Stops the scan and discards the unfinished batch (your cached thumbnails stay cached so future scans remain instant).

---

## 3. Fast "Sort-to-Print" Triage

In **Triage**, burst shots and near-duplicates are automatically stacked behind their sharpest frame so you review each moment once:

- **Print (`P` / `→` / Swipe Right)**: Sends the photo into your Print Basket.
- **Maybe (`M` / `↑` / Swipe Up)**: Places the photo on your shortlist in case you have room left or want to swap later.
- **Skip (`S` / `←` / Swipe Left)**: Hides the photo for this print run (your original file on disk is untouched).
- **Undo (`U` / `Ctrl+Z`)**: Reverts your last decision and steps back to that photo. Undo history is stored in SQLite, so it works even after reopening the app.
- **Compare Loupe (`C`)**: Opens all frames in a burst stack (or neighboring frames from the same Moment) side-by-side. Scroll or use `+ / -` to zoom up to `4×` and drag on any frame to pan **all frames together in lockstep** so you can check eye sharpness or expressions. Click **Pick & Print** on whichever frame wins.
- **Crop Frame Toggle**: Click **Crop Frame** in the top bar anytime during triage to preview how your chosen print ratio trims the edges.
- **Memory Notes**: Type a quick note or date recollection in the caption box below the photo—it saves automatically and prints beneath the thumbnail on your PDF Contact Sheet and inside your CSV manifest.
- **Saved Quick Filters**: Type any keyword in the filter bar (camera model, `RAW`, folder name, badge, or caption text) and click **Save Search** to pin it as a one-click filter chip.

---

## 4. Print Basket, Crop Check & Story Gaps

Switch to **Basket** once you've made a pass through your photos:

1. **Story Gap Check**: Look at the month-by-month timeline strip across the top. Months with prints in your basket glow green; skipped months appear dashed with `0 chosen`. Click any month to jump straight back to its Moments in Triage if you realize you left out part of a trip.
2. **Visual Crop Adjustment**:
   - Every photo displays a bright print window with trimmed outer margins shaded.
   - **Drag directly inside any photo** to slide the crop center (`crop_x`, `crop_y`) so heads, horizons, or subjects sit right where you want them.
   - Need one panoramic landscape left uncropped or printed square? Use the per-card aspect dropdown to override the batch format for that single photo.
3. **Sequence Ordering & Swapping**:
   - In **Album Sequence** view, drag cards (or use the `←` / `→` arrows) to put your prints in exact story order (`#001`, `#002`, …).
   - Switch to the **Maybe Shortlist** tab to promote strong runners-up into your Print Basket, or click **Move to Maybe** on weaker picks if you're over your target count.

---

## 5. Exporting Your Print-Ready Folder

In **Export**:
1. Pick any destination folder outside your original photo directories (or leave blank to create a clean timestamped folder inside `exports/`).
2. Click **Export Print-Ready Photos**. Memory Machine generates:
   - `Prints/001_YYYY-MM-DD_Event.jpg`, `002_...` — auto-oriented, converted to **sRGB** with embedded ICC profile, cropped to your confirmed framing, saved at `94%` 4:4:4 JPEG quality with **300 DPI** metadata.
   - `Contact_Sheet.pdf` — a warm archival proof sheet showing thumbnails, `#001` sequence numbers, capture dates, DPI specs, and your italic memory notes/captions.
   - `Print_Manifest.csv` — spreadsheet index linking every numbered print back to its caption and original source/RAW path.
   - `Archive_Favorites.json` & `Project_Backup.json` — your starred favorites and complete session backup for reprinting or revisiting years down the road.
