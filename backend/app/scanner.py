from __future__ import annotations

import json
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from .config import load_app_config
from .curation import (
    analyze_single_logical_item,
    discover_logical_files,
    populate_batch_moments_and_photos,
    upsert_saved_search,
)
from .db import get_db

# Thread-safe control flags for active background scans:
# value in {'run', 'pause', 'stop_keep', 'stop_discard'}
_SCAN_SIGNALS: dict[str, str] = {}
_SCAN_THREADS: dict[str, threading.Thread] = {}
_SCAN_LOCK = threading.Lock()


def get_persisted_app_state() -> dict[str, Any]:
    with get_db() as conn:
        rows = conn.execute("SELECT key, value_json FROM app_state").fetchall()
    out: dict[str, Any] = {}
    for r in rows:
        try:
            out[r["key"]] = json.loads(r["value_json"])
        except Exception:
            out[r["key"]] = None
    return out


def patch_persisted_app_state(updates: dict[str, Any]) -> dict[str, Any]:
    now_iso = datetime.now().isoformat(timespec="seconds")
    with get_db() as conn:
        for k, val in updates.items():
            conn.execute(
                """
                INSERT INTO app_state (key, value_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (k, json.dumps(val), now_iso),
            )
    return get_persisted_app_state()


def get_scan_progress(batch_id: str) -> dict[str, Any]:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT id, name, scan_status, scan_total_files, scan_processed_files,
                   scan_cached_hits, scan_current_file, scan_error, scan_analyzed_json, updated_at
            FROM batches WHERE id = ?
            """,
            (batch_id,),
        ).fetchone()
        if not row:
            raise KeyError(f"Scan batch not found: {batch_id}")
        photo_cnt = conn.execute(
            "SELECT COUNT(*) AS cnt FROM photos WHERE batch_id = ?", (batch_id,)
        ).fetchone()["cnt"]

    analyzed_so_far = 0
    if row["scan_analyzed_json"]:
        try:
            analyzed_so_far = len(json.loads(row["scan_analyzed_json"]))
        except Exception:
            analyzed_so_far = 0

    total = max(0, int(row["scan_total_files"] or 0))
    processed = max(0, int(row["scan_processed_files"] or 0))
    pct = int(round((processed / total) * 100)) if total > 0 else 0

    return {
        "batch_id": row["id"],
        "name": row["name"],
        "scan_status": row["scan_status"],
        "total_files": total,
        "processed_files": processed,
        "cached_hits": int(row["scan_cached_hits"] or 0),
        "matched_photos_so_far": photo_cnt if photo_cnt > 0 else analyzed_so_far,
        "current_file": row["scan_current_file"] or "",
        "percent": min(100, pct),
        "error": row["scan_error"],
        "updated_at": row["updated_at"],
    }


def _scan_worker(batch_id: str, pace_ms: int = 45) -> None:
    cfg = load_app_config()
    try:
        with get_db() as conn:
            row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
            if not row:
                return
            pending: list[dict[str, Any]] = json.loads(row["scan_pending_json"] or "[]")
            analyzed: list[dict[str, Any]] = json.loads(row["scan_analyzed_json"] or "[]")
            processed = int(row["scan_processed_files"] or 0)
            cached_hits = int(row["scan_cached_hits"] or 0)
            requested_name = row["name"]
            date_from = row["date_from"]
            date_to = row["date_to"]
            use_gps = bool(row["use_gps_grouping"])

        dt_from_ts = datetime.fromisoformat(f"{date_from}T00:00:00").timestamp() if date_from else None
        dt_to_ts = datetime.fromisoformat(f"{date_to}T23:59:59").timestamp() if date_to else None

        while pending:
            with _SCAN_LOCK:
                sig = _SCAN_SIGNALS.get(batch_id, "run")

            if sig == "pause":
                now_iso = datetime.now().isoformat(timespec="seconds")
                with get_db() as conn:
                    conn.execute(
                        """
                        UPDATE batches
                        SET scan_status = 'paused',
                            scan_pending_json = ?,
                            scan_analyzed_json = ?,
                            scan_processed_files = ?,
                            scan_cached_hits = ?,
                            updated_at = ?
                        WHERE id = ?
                        """,
                        (json.dumps(pending), json.dumps(analyzed), processed, cached_hits, now_iso, batch_id),
                    )
                return

            if sig in ("stop_keep", "stop_discard"):
                now_iso = datetime.now().isoformat(timespec="seconds")
                with get_db() as conn:
                    if sig == "stop_discard" or not analyzed:
                        conn.execute("DELETE FROM batches WHERE id = ?", (batch_id,))
                    else:
                        populate_batch_moments_and_photos(
                            conn, batch_id, requested_name, analyzed, use_gps, cfg
                        )
                        conn.execute(
                            """
                            UPDATE batches
                            SET scan_status = 'stopped',
                                scan_current_file = '',
                                scan_pending_json = '[]',
                                scan_analyzed_json = NULL,
                                scan_processed_files = ?,
                                scan_cached_hits = ?,
                                updated_at = ?
                            WHERE id = ?
                            """,
                            (processed, cached_hits, now_iso, batch_id),
                        )
                return

            item = pending.pop(0)
            current_label = f"{item['folder_name']} / {item['display_filename']}"
            now_iso = datetime.now().isoformat(timespec="seconds")

            # Broadcast exact file currently being scanned before analyzing it
            with get_db() as conn:
                conn.execute(
                    """
                    UPDATE batches
                    SET scan_current_file = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (current_label, now_iso, batch_id),
                )

            if pace_ms > 0:
                time.sleep(pace_ms / 1000.0)

            with get_db() as conn:
                merged, was_cached = analyze_single_logical_item(conn, item, dt_from_ts, dt_to_ts, now_iso)
                processed += 1
                if was_cached:
                    cached_hits += 1
                if merged is not None:
                    analyzed.append(merged)

                conn.execute(
                    """
                    UPDATE batches
                    SET scan_processed_files = ?,
                        scan_cached_hits = ?,
                        scan_pending_json = ?,
                        scan_analyzed_json = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (processed, cached_hits, json.dumps(pending), json.dumps(analyzed), now_iso, batch_id),
                )

        # Completed all files in queue
        now_iso = datetime.now().isoformat(timespec="seconds")
        with get_db() as conn:
            if not analyzed:
                conn.execute(
                    """
                    UPDATE batches
                    SET scan_status = 'error',
                        scan_error = 'No photos matched your date or folder filter criteria.',
                        scan_current_file = '',
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (now_iso, batch_id),
                )
                return

            populate_batch_moments_and_photos(conn, batch_id, requested_name, analyzed, use_gps, cfg)
            conn.execute(
                """
                UPDATE batches
                SET scan_status = 'completed',
                    scan_current_file = '',
                    scan_pending_json = NULL,
                    scan_analyzed_json = NULL,
                    updated_at = ?
                WHERE id = ?
                """,
                (now_iso, batch_id),
            )
        patch_persisted_app_state({"active_batch_id": batch_id})

    except Exception as exc:
        now_iso = datetime.now().isoformat(timespec="seconds")
        with get_db() as conn:
            conn.execute(
                "UPDATE batches SET scan_status = 'error', scan_error = ?, updated_at = ? WHERE id = ?",
                (str(exc), now_iso, batch_id),
            )
    finally:
        with _SCAN_LOCK:
            _SCAN_THREADS.pop(batch_id, None)
            _SCAN_SIGNALS.pop(batch_id, None)


def start_async_batch_scan(
    name: str,
    source_folders: list[str],
    preset_id: str,
    target_count: int | None = 50,
    date_from: str | None = None,
    date_to: str | None = None,
    folder_filter: str | None = None,
    use_gps_grouping: bool = True,
    pace_ms: int = 45,
) -> dict[str, Any]:
    """
    Save the search, discover logical photo files, persist a resumable scan queue in SQLite,
    and launch the background worker showing live per-file progress with Pause / Resume / Stop.
    """
    cfg = load_app_config()
    resolved_folders: list[str] = []
    for folder in source_folders:
        p = Path(folder).expanduser().resolve()
        if not p.exists() or not p.is_dir():
            raise ValueError(f"Source folder does not exist or is not a directory: {folder}")
        resolved_folders.append(str(p))

    if not resolved_folders:
        raise ValueError("Please provide at least one valid source folder.")

    saved_search = upsert_saved_search(
        label=name or None,
        source_folders=resolved_folders,
        preset_id=preset_id,
        target_count=target_count,
        date_from=date_from,
        date_to=date_to,
        folder_filter=folder_filter,
        use_gps_grouping=use_gps_grouping,
    )

    logical_files = discover_logical_files(resolved_folders, folder_filter=folder_filter, cfg=cfg)
    if not logical_files:
        raise ValueError("No supported photos (JPEG, PNG, HEIC, TIFF, or RAW) were found in the selected folder(s).")

    batch_id = f"batch_{uuid.uuid4().hex[:12]}"
    now_iso = datetime.now().isoformat(timespec="seconds")
    initial_title = (name or "").strip() or "Scanning Photo Batch…"
    first_label = f"{logical_files[0]['folder_name']} / {logical_files[0]['display_filename']}"

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO batches (
                id, name, source_folders_json, preset_id, target_count,
                date_from, date_to, folder_filter, use_gps_grouping,
                current_stage, current_cursor_photo_id,
                scan_status, scan_total_files, scan_processed_files, scan_cached_hits,
                scan_current_file, scan_pending_json, scan_analyzed_json,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'triage', NULL, 'scanning', ?, 0, 0, ?, ?, '[]', ?, ?)
            """,
            (
                batch_id,
                initial_title,
                json.dumps(resolved_folders),
                preset_id,
                target_count,
                date_from or None,
                date_to or None,
                folder_filter or None,
                1 if use_gps_grouping else 0,
                len(logical_files),
                first_label,
                json.dumps(logical_files),
                now_iso,
                now_iso,
            ),
        )

    patch_persisted_app_state({"last_scanning_batch_id": batch_id})

    with _SCAN_LOCK:
        _SCAN_SIGNALS[batch_id] = "run"
        worker = threading.Thread(target=_scan_worker, args=(batch_id, pace_ms), daemon=True)
        _SCAN_THREADS[batch_id] = worker
        worker.start()

    return {
        "scan": get_scan_progress(batch_id),
        "saved_search": saved_search,
    }


def pause_batch_scan(batch_id: str) -> dict[str, Any]:
    with _SCAN_LOCK:
        if batch_id in _SCAN_THREADS:
            _SCAN_SIGNALS[batch_id] = "pause"
        else:
            with get_db() as conn:
                conn.execute(
                    "UPDATE batches SET scan_status = 'paused' WHERE id = ? AND scan_status = 'scanning'",
                    (batch_id,),
                )
    # Give worker a brief moment to commit pause if right between files
    for _ in range(12):
        prog = get_scan_progress(batch_id)
        if prog["scan_status"] != "scanning":
            return prog
        time.sleep(0.03)
    return get_scan_progress(batch_id)


def resume_batch_scan(batch_id: str, pace_ms: int = 45) -> dict[str, Any]:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if not row:
            raise KeyError(f"Batch not found: {batch_id}")
        if row["scan_status"] == "completed":
            return get_scan_progress(batch_id)
        pending = json.loads(row["scan_pending_json"] or "[]")
        if not pending and row["scan_status"] != "completed":
            # Nothing left to scan; finalize immediately
            analyzed = json.loads(row["scan_analyzed_json"] or "[]")
            populate_batch_moments_and_photos(
                conn, batch_id, row["name"], analyzed, bool(row["use_gps_grouping"]), load_app_config()
            )
            conn.execute(
                "UPDATE batches SET scan_status = 'completed', scan_current_file = '' WHERE id = ?",
                (batch_id,),
            )
            return get_scan_progress(batch_id)

        conn.execute(
            "UPDATE batches SET scan_status = 'scanning', updated_at = ? WHERE id = ?",
            (datetime.now().isoformat(timespec="seconds"), batch_id),
        )

    with _SCAN_LOCK:
        if batch_id not in _SCAN_THREADS:
            _SCAN_SIGNALS[batch_id] = "run"
            worker = threading.Thread(target=_scan_worker, args=(batch_id, pace_ms), daemon=True)
            _SCAN_THREADS[batch_id] = worker
            worker.start()
        else:
            _SCAN_SIGNALS[batch_id] = "run"

    return get_scan_progress(batch_id)


def stop_batch_scan(batch_id: str, keep_partial: bool = True) -> dict[str, Any]:
    sig = "stop_keep" if keep_partial else "stop_discard"
    thread_to_join: threading.Thread | None = None
    with _SCAN_LOCK:
        if batch_id in _SCAN_THREADS:
            _SCAN_SIGNALS[batch_id] = sig
            thread_to_join = _SCAN_THREADS.get(batch_id)

    if thread_to_join is not None:
        thread_to_join.join(timeout=2.5)
    else:
        # Already paused / not currently running in a thread -> finalize or discard directly in DB
        cfg = load_app_config()
        now_iso = datetime.now().isoformat(timespec="seconds")
        with get_db() as conn:
            row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
            if not row:
                return {"batch_id": batch_id, "scan_status": "discarded", "kept_partial": False}
            analyzed = json.loads(row["scan_analyzed_json"] or "[]")
            if not keep_partial or not analyzed:
                conn.execute("DELETE FROM batches WHERE id = ?", (batch_id,))
                return {"batch_id": batch_id, "scan_status": "discarded", "kept_partial": False}

            populate_batch_moments_and_photos(
                conn, batch_id, row["name"], analyzed, bool(row["use_gps_grouping"]), cfg
            )
            conn.execute(
                """
                UPDATE batches
                SET scan_status = 'stopped',
                    scan_current_file = '',
                    scan_pending_json = '[]',
                    scan_analyzed_json = NULL,
                    updated_at = ?
                WHERE id = ?
                """,
                (now_iso, batch_id),
            )

    try:
        prog = get_scan_progress(batch_id)
        return {**prog, "kept_partial": True}
    except KeyError:
        return {"batch_id": batch_id, "scan_status": "discarded", "kept_partial": False}
