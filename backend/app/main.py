from __future__ import annotations

import os
import string
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import (
    DEFAULT_EXPORTS_DIR,
    PROJECT_ROOT,
    SAMPLE_PHOTOS_DIR,
    get_supported_extension_sets,
    load_app_config,
)
from .curation import (
    create_and_index_batch,
    get_batch_state,
    list_recent_batches,
    list_saved_searches,
    serialize_photo,
    serialize_saved_search,
    upsert_saved_search,
)
from .db import get_db, init_db
from .exporter import run_batch_export
from .imaging import analyze_and_cache_file
from .scanner import (
    get_persisted_app_state,
    get_scan_progress,
    patch_persisted_app_state,
    pause_batch_scan,
    resume_batch_scan,
    start_async_batch_scan,
    stop_batch_scan,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Memory Machine Local API",
    description="Personal, 100% local, read-only photo curation and print-ready export.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CreateBatchRequest(BaseModel):
    name: str = ""
    source_folders: list[str] = Field(min_length=1)
    preset_id: str = "4x6"
    target_count: int | None = 50
    date_from: str | None = None
    date_to: str | None = None
    folder_filter: str | None = None
    use_gps_grouping: bool = True
    pace_ms: int = 55


class SaveSearchRequest(BaseModel):
    label: str | None = None
    source_folders: list[str] = Field(min_length=1)
    preset_id: str = "4x6"
    target_count: int | None = 50
    date_from: str | None = None
    date_to: str | None = None
    folder_filter: str | None = None
    use_gps_grouping: bool = True


class UpdateSavedSearchRequest(BaseModel):
    label: str | None = None
    is_pinned: bool | None = None


class StopScanRequest(BaseModel):
    keep_partial: bool = True


class UpdateBatchRequest(BaseModel):
    name: str | None = None
    preset_id: str | None = None
    target_count: int | None = None
    clear_target_count: bool = False
    current_stage: str | None = None
    current_cursor_photo_id: str | None = None


class DecidePhotoRequest(BaseModel):
    photo_id: str
    status: str
    next_cursor_photo_id: str | None = None


class PromoteFrameRequest(BaseModel):
    photo_id: str
    also_add_to_print: bool = False


class UpdatePhotoRequest(BaseModel):
    caption: str | None = None
    crop_x: float | None = None
    crop_y: float | None = None
    crop_zoom: float | None = None
    preset_override: str | None = None
    is_favorite: bool | None = None
    status: str | None = None


class ReorderBasketRequest(BaseModel):
    photo_ids: list[str]


class ExportBatchRequest(BaseModel):
    output_dir: str | None = None
    jpeg_quality: int = 94
    apply_crop: bool = True
    include_contact_sheet: bool = True
    include_csv_manifest: bool = True
    include_project_backup: bool = True
    include_favorites_archive: bool = True


@app.get("/api/config")
def api_get_config() -> dict[str, Any]:
    cfg = load_app_config()
    has_samples = SAMPLE_PHOTOS_DIR.exists() and any(SAMPLE_PHOTOS_DIR.rglob("*.*"))
    return {
        **cfg,
        "paths": {
            "project_root": str(PROJECT_ROOT),
            "sample_photos_dir": str(SAMPLE_PHOTOS_DIR),
            "has_sample_photos": has_samples,
            "default_exports_dir": str(DEFAULT_EXPORTS_DIR),
            "home_dir": str(Path.home()),
        },
    }


@app.get("/api/app-state")
def api_get_app_state() -> dict[str, Any]:
    return {"state": get_persisted_app_state()}


@app.patch("/api/app-state")
def api_patch_app_state(updates: dict[str, Any]) -> dict[str, Any]:
    return {"state": patch_persisted_app_state(updates)}


@app.get("/api/saved-searches")
def api_list_saved_searches() -> dict[str, Any]:
    return {"searches": list_saved_searches()}


@app.post("/api/saved-searches")
def api_save_search(req: SaveSearchRequest) -> dict[str, Any]:
    saved = upsert_saved_search(
        label=req.label,
        source_folders=req.source_folders,
        preset_id=req.preset_id,
        target_count=req.target_count,
        date_from=req.date_from,
        date_to=req.date_to,
        folder_filter=req.folder_filter,
        use_gps_grouping=req.use_gps_grouping,
    )
    return {"search": saved, "searches": list_saved_searches()}


@app.patch("/api/saved-searches/{search_id}")
def api_update_saved_search(search_id: str, req: UpdateSavedSearchRequest) -> dict[str, Any]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM saved_searches WHERE id = ?", (search_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Saved search not found")
        new_label = req.label.strip() if (req.label is not None and req.label.strip()) else row["label"]
        new_pin = (1 if req.is_pinned else 0) if req.is_pinned is not None else row["is_pinned"]
        conn.execute(
            "UPDATE saved_searches SET label = ?, is_pinned = ? WHERE id = ?",
            (new_label, new_pin, search_id),
        )
        updated = conn.execute("SELECT * FROM saved_searches WHERE id = ?", (search_id,)).fetchone()
    return {"search": serialize_saved_search(updated), "searches": list_saved_searches()}


@app.delete("/api/saved-searches/{search_id}")
def api_delete_saved_search(search_id: str) -> dict[str, Any]:
    with get_db() as conn:
        conn.execute("DELETE FROM saved_searches WHERE id = ?", (search_id,))
    return {"deleted": search_id, "searches": list_saved_searches()}


@app.get("/api/fs/browse")
def api_browse_filesystem(path: str | None = Query(default=None)) -> dict[str, Any]:
    """Read-only local directory browser supporting Linux, macOS, and Windows drive roots."""
    std_exts, heif_exts, raw_exts = get_supported_extension_sets()
    all_exts = std_exts | heif_exts | raw_exts

    roots: list[dict[str, str]] = []
    if os.name == "nt":
        for letter in string.ascii_uppercase:
            drive = f"{letter}:\\"
            if os.path.exists(drive):
                roots.append({"label": f"Drive ({letter}:)", "path": drive})
    else:
        roots.append({"label": "Home", "path": str(Path.home())})
        roots.append({"label": "Project Root", "path": str(PROJECT_ROOT)})
    if SAMPLE_PHOTOS_DIR.exists():
        roots.insert(0, {"label": "Sample Photos Roll", "path": str(SAMPLE_PHOTOS_DIR)})

    target = Path(path).expanduser() if path else (SAMPLE_PHOTOS_DIR if SAMPLE_PHOTOS_DIR.exists() else Path.home())
    try:
        target = target.resolve()
    except Exception:
        target = Path.home()

    if not target.exists() or not target.is_dir():
        target = Path.home()

    entries: list[dict[str, Any]] = []
    direct_photo_count = 0
    try:
        with os.scandir(target) as it:
            for entry in it:
                if entry.name.startswith("."):
                    continue
                try:
                    if entry.is_dir(follow_symlinks=False):
                        sub_photos = 0
                        try:
                            with os.scandir(entry.path) as sub_it:
                                for s in sub_it:
                                    if s.is_file() and Path(s.name).suffix.lower() in all_exts:
                                        sub_photos += 1
                        except OSError:
                            pass
                        entries.append(
                            {
                                "name": entry.name,
                                "path": str(Path(entry.path).resolve()),
                                "direct_photos": sub_photos,
                            }
                        )
                    elif entry.is_file() and Path(entry.name).suffix.lower() in all_exts:
                        direct_photo_count += 1
                except OSError:
                    continue
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=f"Permission denied reading directory: {target}") from exc

    entries.sort(key=lambda e: e["name"].lower())
    parent = str(target.parent) if target.parent != target else None

    return {
        "current_path": str(target),
        "parent_path": parent,
        "direct_photo_count": direct_photo_count,
        "roots": roots,
        "directories": entries,
    }


@app.get("/api/batches")
def api_list_batches() -> dict[str, Any]:
    return {"batches": list_recent_batches()}


@app.post("/api/batches")
def api_create_batch(req: CreateBatchRequest) -> dict[str, Any]:
    try:
        state = create_and_index_batch(
            name=req.name,
            source_folders=req.source_folders,
            preset_id=req.preset_id,
            target_count=req.target_count,
            date_from=req.date_from,
            date_to=req.date_to,
            folder_filter=req.folder_filter,
            use_gps_grouping=req.use_gps_grouping,
        )
        patch_persisted_app_state({"active_batch_id": state["batch"]["id"]})
        return state
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/batches/scan")
def api_start_batch_scan(req: CreateBatchRequest) -> dict[str, Any]:
    try:
        return start_async_batch_scan(
            name=req.name,
            source_folders=req.source_folders,
            preset_id=req.preset_id,
            target_count=req.target_count,
            date_from=req.date_from,
            date_to=req.date_to,
            folder_filter=req.folder_filter,
            use_gps_grouping=req.use_gps_grouping,
            pace_ms=max(0, min(500, req.pace_ms)),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/batches/{batch_id}/scan")
def api_get_batch_scan(batch_id: str) -> dict[str, Any]:
    try:
        return get_scan_progress(batch_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/batches/{batch_id}/scan/pause")
def api_pause_batch_scan(batch_id: str) -> dict[str, Any]:
    try:
        return pause_batch_scan(batch_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/batches/{batch_id}/scan/resume")
def api_resume_batch_scan(batch_id: str) -> dict[str, Any]:
    try:
        return resume_batch_scan(batch_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/batches/{batch_id}/scan/stop")
def api_stop_batch_scan(batch_id: str, req: StopScanRequest) -> dict[str, Any]:
    return stop_batch_scan(batch_id, keep_partial=req.keep_partial)


@app.get("/api/batches/{batch_id}")
def api_get_batch(batch_id: str) -> dict[str, Any]:
    try:
        state = get_batch_state(batch_id)
        patch_persisted_app_state({"active_batch_id": batch_id})
        return state
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.patch("/api/batches/{batch_id}")
def api_update_batch(batch_id: str, req: UpdateBatchRequest) -> dict[str, Any]:
    now_iso = datetime.now().isoformat(timespec="seconds")
    with get_db() as conn:
        row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Batch not found")

        new_name = req.name if req.name is not None else row["name"]
        new_preset = req.preset_id if req.preset_id is not None else row["preset_id"]
        if req.clear_target_count:
            new_target = None
        elif req.target_count is not None:
            new_target = req.target_count
        else:
            new_target = row["target_count"]
        new_stage = req.current_stage if req.current_stage is not None else row["current_stage"]
        new_cursor = (
            req.current_cursor_photo_id
            if req.current_cursor_photo_id is not None
            else row["current_cursor_photo_id"]
        )

        conn.execute(
            """
            UPDATE batches
            SET name = ?, preset_id = ?, target_count = ?, current_stage = ?,
                current_cursor_photo_id = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_name, new_preset, new_target, new_stage, new_cursor, now_iso, batch_id),
        )

    return get_batch_state(batch_id)


@app.delete("/api/batches/{batch_id}")
def api_delete_batch(batch_id: str) -> dict[str, Any]:
    with get_db() as conn:
        conn.execute("DELETE FROM batches WHERE id = ?", (batch_id,))
    st = get_persisted_app_state()
    if st.get("active_batch_id") == batch_id:
        patch_persisted_app_state({"active_batch_id": None})
    return {"deleted": batch_id}


@app.post("/api/batches/{batch_id}/decide")
def api_decide_photo(batch_id: str, req: DecidePhotoRequest) -> dict[str, Any]:
    if req.status not in ("print", "maybe", "skip", "unreviewed"):
        raise HTTPException(status_code=400, detail="Invalid status")

    cfg = load_app_config()
    now_iso = datetime.now().isoformat(timespec="seconds")

    with get_db() as conn:
        batch_row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if not batch_row:
            raise HTTPException(status_code=404, detail="Batch not found")

        photo_row = conn.execute(
            "SELECT * FROM photos WHERE id = ? AND batch_id = ?", (req.photo_id, batch_id)
        ).fetchone()
        if not photo_row:
            raise HTTPException(status_code=404, detail="Photo not found in batch")

        prev_status = photo_row["status"]
        prev_order = photo_row["basket_order"]
        prev_cursor = batch_row["current_cursor_photo_id"]

        new_order = prev_order
        if req.status == "print" and prev_status != "print":
            max_ord = conn.execute(
                "SELECT COALESCE(MAX(basket_order), 0) AS m FROM photos WHERE batch_id = ? AND status = 'print'",
                (batch_id,),
            ).fetchone()["m"]
            new_order = int(max_ord) + 1
        elif req.status != "print":
            new_order = None

        conn.execute(
            "UPDATE photos SET status = ?, basket_order = ? WHERE id = ?",
            (req.status, new_order, req.photo_id),
        )

        conn.execute(
            """
            INSERT INTO decision_history (
                batch_id, photo_id, prev_status, new_status,
                prev_basket_order, prev_cursor_photo_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (batch_id, req.photo_id, prev_status, req.status, prev_order, prev_cursor, now_iso),
        )

        next_cursor = req.next_cursor_photo_id or req.photo_id
        conn.execute(
            "UPDATE batches SET current_cursor_photo_id = ?, updated_at = ? WHERE id = ?",
            (next_cursor, now_iso, batch_id),
        )

        updated_photo = conn.execute("SELECT * FROM photos WHERE id = ?", (req.photo_id,)).fetchone()

    return {
        "photo": serialize_photo(updated_photo, batch_row["preset_id"], cfg),
        "cursor_photo_id": next_cursor,
        "undo_available": True,
    }


@app.post("/api/batches/{batch_id}/undo")
def api_undo_decision(batch_id: str) -> dict[str, Any]:
    cfg = load_app_config()
    now_iso = datetime.now().isoformat(timespec="seconds")

    with get_db() as conn:
        batch_row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if not batch_row:
            raise HTTPException(status_code=404, detail="Batch not found")

        hist = conn.execute(
            "SELECT * FROM decision_history WHERE batch_id = ? ORDER BY id DESC LIMIT 1",
            (batch_id,),
        ).fetchone()
        if not hist:
            raise HTTPException(status_code=400, detail="Nothing to undo")

        conn.execute(
            "UPDATE photos SET status = ?, basket_order = ? WHERE id = ?",
            (hist["prev_status"], hist["prev_basket_order"], hist["photo_id"]),
        )
        conn.execute("DELETE FROM decision_history WHERE id = ?", (hist["id"],))

        restore_cursor = hist["photo_id"]
        conn.execute(
            "UPDATE batches SET current_cursor_photo_id = ?, updated_at = ? WHERE id = ?",
            (restore_cursor, now_iso, batch_id),
        )

        updated_photo = conn.execute("SELECT * FROM photos WHERE id = ?", (hist["photo_id"],)).fetchone()
        remaining = conn.execute(
            "SELECT COUNT(*) AS cnt FROM decision_history WHERE batch_id = ?", (batch_id,)
        ).fetchone()["cnt"]

    return {
        "photo": serialize_photo(updated_photo, batch_row["preset_id"], cfg),
        "cursor_photo_id": restore_cursor,
        "undo_available": remaining > 0,
    }


@app.post("/api/batches/{batch_id}/promote-frame")
def api_promote_stack_frame(batch_id: str, req: PromoteFrameRequest) -> dict[str, Any]:
    """Promote an alternate burst/duplicate frame to be the primary stack pick."""
    now_iso = datetime.now().isoformat(timespec="seconds")
    with get_db() as conn:
        photo_row = conn.execute(
            "SELECT * FROM photos WHERE id = ? AND batch_id = ?", (req.photo_id, batch_id)
        ).fetchone()
        if not photo_row:
            raise HTTPException(status_code=404, detail="Photo not found")

        stack_id = photo_row["stack_id"]
        old_primary = conn.execute(
            "SELECT * FROM photos WHERE batch_id = ? AND stack_id = ? AND is_stack_primary = 1",
            (batch_id, stack_id),
        ).fetchone()

        conn.execute(
            "UPDATE photos SET is_stack_primary = 0 WHERE batch_id = ? AND stack_id = ?",
            (batch_id, stack_id),
        )

        inherited_status = photo_row["status"]
        inherited_order = photo_row["basket_order"]
        if req.also_add_to_print:
            inherited_status = "print"
            if inherited_order is None:
                max_ord = conn.execute(
                    "SELECT COALESCE(MAX(basket_order), 0) AS m FROM photos WHERE batch_id = ? AND status = 'print'",
                    (batch_id,),
                ).fetchone()["m"]
                inherited_order = int(max_ord) + 1
            if old_primary and old_primary["id"] != req.photo_id and old_primary["status"] == "print":
                conn.execute(
                    "UPDATE photos SET status = 'unreviewed', basket_order = NULL WHERE id = ?",
                    (old_primary["id"],),
                )

        conn.execute(
            "UPDATE photos SET is_stack_primary = 1, status = ?, basket_order = ? WHERE id = ?",
            (inherited_status, inherited_order, req.photo_id),
        )
        conn.execute(
            "UPDATE batches SET current_cursor_photo_id = ?, updated_at = ? WHERE id = ?",
            (req.photo_id, now_iso, batch_id),
        )

    return get_batch_state(batch_id)


@app.patch("/api/photos/{photo_id}")
def api_update_photo(photo_id: str, req: UpdatePhotoRequest) -> dict[str, Any]:
    cfg = load_app_config()
    now_iso = datetime.now().isoformat(timespec="seconds")

    with get_db() as conn:
        row = conn.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Photo not found")

        batch_row = conn.execute("SELECT * FROM batches WHERE id = ?", (row["batch_id"],)).fetchone()

        caption = req.caption if req.caption is not None else row["caption"]
        crop_x = max(0.0, min(1.0, req.crop_x)) if req.crop_x is not None else row["crop_x"]
        crop_y = max(0.0, min(1.0, req.crop_y)) if req.crop_y is not None else row["crop_y"]
        crop_zoom = max(1.0, min(2.5, req.crop_zoom)) if req.crop_zoom is not None else row["crop_zoom"]

        if req.preset_override is not None:
            preset_override = req.preset_override if req.preset_override.strip() != "" else None
        else:
            preset_override = row["preset_override"]

        is_fav = (1 if req.is_favorite else 0) if req.is_favorite is not None else row["is_favorite"]

        status = row["status"]
        basket_order = row["basket_order"]
        if req.status is not None:
            if req.status not in ("print", "maybe", "skip", "unreviewed"):
                raise HTTPException(status_code=400, detail="Invalid status")
            status = req.status
            if status == "print" and row["status"] != "print":
                max_ord = conn.execute(
                    "SELECT COALESCE(MAX(basket_order), 0) AS m FROM photos WHERE batch_id = ? AND status = 'print'",
                    (row["batch_id"],),
                ).fetchone()["m"]
                basket_order = int(max_ord) + 1
            elif status != "print":
                basket_order = None

        conn.execute(
            """
            UPDATE photos
            SET caption = ?, crop_x = ?, crop_y = ?, crop_zoom = ?,
                preset_override = ?, is_favorite = ?, status = ?, basket_order = ?
            WHERE id = ?
            """,
            (caption, crop_x, crop_y, crop_zoom, preset_override, is_fav, status, basket_order, photo_id),
        )
        conn.execute("UPDATE batches SET updated_at = ? WHERE id = ?", (now_iso, row["batch_id"]))

        updated = conn.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone()

    return {"photo": serialize_photo(updated, batch_row["preset_id"], cfg)}


@app.post("/api/batches/{batch_id}/reorder-basket")
def api_reorder_basket(batch_id: str, req: ReorderBasketRequest) -> dict[str, Any]:
    now_iso = datetime.now().isoformat(timespec="seconds")
    with get_db() as conn:
        for order_idx, pid in enumerate(req.photo_ids, start=1):
            conn.execute(
                "UPDATE photos SET basket_order = ? WHERE id = ? AND batch_id = ?",
                (order_idx, pid, batch_id),
            )
        conn.execute("UPDATE batches SET updated_at = ? WHERE id = ?", (now_iso, batch_id))
    return {"basket_order": req.photo_ids}


@app.get("/api/photos/{photo_id}/image")
def api_get_photo_image(photo_id: str, kind: str = Query(default="preview")) -> FileResponse:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Photo not found")

    cache_file = Path(row["thumb_cache_path"] if kind == "thumb" else row["preview_cache_path"])
    if not cache_file.exists():
        src_path = Path(row["primary_path"])
        if not src_path.exists():
            raise HTTPException(status_code=404, detail="Source image no longer accessible")
        meta = analyze_and_cache_file(src_path)
        cache_file = Path(meta["thumb_cache_path"] if kind == "thumb" else meta["preview_cache_path"])

    return FileResponse(
        cache_file,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.post("/api/batches/{batch_id}/export")
def api_export_batch(batch_id: str, req: ExportBatchRequest) -> dict[str, Any]:
    try:
        return run_batch_export(
            batch_id=batch_id,
            output_dir=req.output_dir,
            jpeg_quality=req.jpeg_quality,
            apply_crop=req.apply_crop,
            include_contact_sheet=req.include_contact_sheet,
            include_csv_manifest=req.include_csv_manifest,
            include_project_backup=req.include_project_backup,
            include_favorites_archive=req.include_favorites_archive,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/batches/{batch_id}/export/file")
def api_download_export_artifact(batch_id: str, filename: str = Query(...)) -> FileResponse:
    allowed = {"Contact_Sheet.pdf", "Print_Manifest.csv", "Project_Backup.json", "Archive_Favorites.json"}
    if filename not in allowed:
        raise HTTPException(status_code=400, detail="Unsupported artifact file")
    with get_db() as conn:
        row = conn.execute("SELECT last_export_dir FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if not row or not row["last_export_dir"]:
            raise HTTPException(status_code=404, detail="No export directory found for this batch")
    fpath = Path(row["last_export_dir"]) / filename
    if not fpath.exists():
        raise HTTPException(status_code=404, detail=f"{filename} not found in export folder")
    media = "application/pdf" if filename.endswith(".pdf") else "application/octet-stream"
    return FileResponse(fpath, media_type=media, filename=filename)


FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
