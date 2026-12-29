from __future__ import annotations

import hashlib
import json
import math
import os
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from .config import get_supported_extension_sets, load_app_config
from .db import get_db
from .imaging import analyze_and_cache_file, build_photo_badges, compute_crop_box_and_metrics

GENERIC_FOLDER_WORDS = {
    "dcim",
    "camera",
    "photos",
    "pictures",
    "images",
    "sample_photos",
    "samples",
    "upload",
    "uploads",
    "export",
    "exports",
    "100msdcf",
    "100apple",
    "100canon",
    "100nikon",
    "100fuji",
    "raw",
    "jpg",
    "jpeg",
}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def hex_hamming_distance(h1: str, h2: str) -> int:
    try:
        return (int(h1, 16) ^ int(h2, 16)).bit_count()
    except Exception:
        return 64


def clean_folder_event_label(folder_name: str) -> str | None:
    cleaned = re.sub(r"^\d{4}[-_.]?\d{0,2}[-_.]?\d{0,2}[-_\s]*", "", folder_name).strip()
    cleaned = re.sub(r"[_-]+", " ", cleaned).strip()
    if not cleaned or cleaned.lower() in GENERIC_FOLDER_WORDS or len(cleaned) < 3:
        return None
    return cleaned.title() if cleaned.islower() else cleaned


def time_of_day_phrase(dt: datetime) -> str:
    hr = dt.hour
    if 5 <= hr < 11:
        return "Morning Light"
    if 11 <= hr < 16:
        return "Midday Session"
    if 16 <= hr < 20:
        return "Golden Hour"
    return "Evening Moment"


def discover_logical_files(
    source_folders: list[str],
    folder_filter: str | None = None,
    cfg: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """
    Walk source folders strictly read-only and pair RAW + JPEG/HEIC/PNG/TIFF sharing a stem in the same directory.
    """
    config = cfg or load_app_config()
    std_exts, heif_exts, raw_exts = get_supported_extension_sets(config)
    raster_exts = std_exts | heif_exts
    all_exts = raster_exts | raw_exts

    raster_rank = {".tif": 0, ".tiff": 0, ".png": 1, ".jpg": 2, ".jpeg": 2, ".heic": 3, ".heif": 3, ".webp": 4}

    grouped: dict[tuple[str, str], dict[str, list[Path]]] = {}
    seen_realpaths: set[str] = set()
    filt = (folder_filter or "").strip().lower()

    for raw_folder in source_folders:
        root = Path(raw_folder).expanduser()
        if not root.exists() or not root.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(
                d for d in dirnames if not d.startswith(".") and d not in ("__MACOSX", "@eaDir", "$RECYCLE.BIN")
            )
            matching_dir = not filt or (filt in dirpath.lower())
            if not matching_dir:
                continue

            canonical_dir = str(Path(dirpath).resolve())
            for fname in sorted(filenames):
                if fname.startswith("."):
                    continue
                fpath = Path(dirpath) / fname
                ext = fpath.suffix.lower()
                if ext not in all_exts:
                    continue
                real_file = str(fpath.resolve())
                if real_file in seen_realpaths:
                    continue
                seen_realpaths.add(real_file)

                key = (canonical_dir, fpath.stem.lower())
                bucket = grouped.setdefault(key, {"raster": [], "raw": []})
                if ext in raw_exts:
                    bucket["raw"].append(fpath)
                else:
                    bucket["raster"].append(fpath)

    logical_items: list[dict[str, Any]] = []
    for (canonical_dir, _), bucket in grouped.items():
        rasters = sorted(bucket["raster"], key=lambda p: (raster_rank.get(p.suffix.lower(), 9), p.name))
        raws = sorted(bucket["raw"], key=lambda p: p.name)

        raster_file = rasters[0] if rasters else None
        raw_file = raws[0] if raws else None
        primary = raster_file or raw_file
        if primary is None:
            continue

        is_pair = bool(raster_file and raw_file)
        stem = primary.stem
        if is_pair and raster_file and raw_file:
            r_ext = raw_file.suffix.lstrip(".").upper()
            j_ext = raster_file.suffix.lstrip(".").upper()
            display_name = f"{stem} ({r_ext}+{j_ext})"
        else:
            display_name = primary.name

        logical_items.append(
            {
                "stem": stem,
                "display_filename": display_name,
                "folder_path": canonical_dir,
                "folder_name": Path(canonical_dir).name,
                "primary_path": str(primary.resolve()),
                "raw_path": str(raw_file.resolve()) if raw_file else None,
                "jpeg_path": str(raster_file.resolve()) if raster_file else None,
                "is_raw_jpeg_pair": 1 if is_pair else 0,
            }
        )

    return logical_items


def upsert_saved_search(
    label: str | None,
    source_folders: list[str],
    preset_id: str,
    target_count: int | None,
    date_from: str | None,
    date_to: str | None,
    folder_filter: str | None,
    use_gps_grouping: bool,
) -> dict[str, Any]:
    """Save or update a folder/filter search configuration in SQLite so all searches are preserved."""
    resolved = [str(Path(f).expanduser().resolve()) for f in source_folders if f.strip()]
    sig_payload = json.dumps(
        {
            "folders": sorted(resolved),
            "preset_id": preset_id,
            "target_count": target_count,
            "date_from": date_from or "",
            "date_to": date_to or "",
            "folder_filter": (folder_filter or "").strip().lower(),
            "use_gps": bool(use_gps_grouping),
        },
        sort_keys=True,
    )
    sig = hashlib.sha256(sig_payload.encode("utf-8")).hexdigest()[:24]
    now_iso = datetime.now().isoformat(timespec="seconds")

    auto_label = (label or "").strip()
    if not auto_label:
        folder_names = [Path(f).name or f for f in resolved]
        base = ", ".join(folder_names[:2])
        if len(folder_names) > 2:
            base += f" +{len(folder_names) - 2}"
        qualifiers: list[str] = []
        if folder_filter and folder_filter.strip():
            qualifiers.append(f"“{folder_filter.strip()}”")
        if date_from or date_to:
            qualifiers.append(f"{date_from or '…'} → {date_to or '…'}")
        auto_label = f"{base} ({' · '.join(qualifiers)})" if qualifiers else base

    with get_db() as conn:
        existing = conn.execute("SELECT * FROM saved_searches WHERE signature = ?", (sig,)).fetchone()
        if existing:
            new_label = (label or "").strip() or existing["label"]
            conn.execute(
                """
                UPDATE saved_searches
                SET label = ?, run_count = run_count + 1, last_used_at = ?
                WHERE id = ?
                """,
                (new_label, now_iso, existing["id"]),
            )
            row = conn.execute("SELECT * FROM saved_searches WHERE id = ?", (existing["id"],)).fetchone()
        else:
            search_id = f"srch_{uuid.uuid4().hex[:10]}"
            conn.execute(
                """
                INSERT INTO saved_searches (
                    id, label, signature, source_folders_json, preset_id, target_count,
                    date_from, date_to, folder_filter, use_gps_grouping,
                    is_pinned, run_count, last_used_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
                """,
                (
                    search_id,
                    auto_label or "Saved Photo Search",
                    sig,
                    json.dumps(resolved),
                    preset_id,
                    target_count,
                    date_from or None,
                    date_to or None,
                    folder_filter or None,
                    1 if use_gps_grouping else 0,
                    now_iso,
                    now_iso,
                ),
            )
            row = conn.execute("SELECT * FROM saved_searches WHERE id = ?", (search_id,)).fetchone()

    return serialize_saved_search(row)


def serialize_saved_search(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "label": row["label"],
        "source_folders": json.loads(row["source_folders_json"]),
        "preset_id": row["preset_id"],
        "target_count": row["target_count"],
        "date_from": row["date_from"],
        "date_to": row["date_to"],
        "folder_filter": row["folder_filter"],
        "use_gps_grouping": bool(row["use_gps_grouping"]),
        "is_pinned": bool(row["is_pinned"]),
        "run_count": row["run_count"],
        "last_used_at": row["last_used_at"],
        "created_at": row["created_at"],
    }


def list_saved_searches() -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM saved_searches ORDER BY is_pinned DESC, last_used_at DESC LIMIT 30"
        ).fetchall()
    return [serialize_saved_search(r) for r in rows]


def analyze_single_logical_item(
    conn: Any,
    item: dict[str, Any],
    dt_from_ts: float | None,
    dt_to_ts: float | None,
    now_iso: str,
) -> tuple[dict[str, Any] | None, bool]:
    """
    Analyze one logical item (using SQLite file_cache if unchanged).
    Returns (merged_photo_dict_or_None_if_filtered, was_cache_hit).
    """
    primary_path = Path(item["primary_path"])
    try:
        st = os.stat(primary_path)
    except OSError:
        return None, False

    cache_key = f"{str(primary_path)}|{st.st_mtime_ns}|{st.st_size}"
    cached_row = conn.execute("SELECT * FROM file_cache WHERE cache_key = ?", (cache_key,)).fetchone()

    meta: dict[str, Any] | None = None
    was_cached = False
    if cached_row:
        if Path(cached_row["thumb_cache_path"]).exists() and Path(cached_row["preview_cache_path"]).exists():
            meta = dict(cached_row)
            was_cached = True

    if meta is None:
        try:
            meta = analyze_and_cache_file(primary_path)
        except Exception:
            return None, False
        conn.execute(
            """
            INSERT OR REPLACE INTO file_cache (
                cache_key, file_path, width, height, orientation,
                captured_at, captured_ts, camera_summary, gps_lat, gps_lon,
                phash, dhash, sharpness, thumb_cache_path, preview_cache_path, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                meta["cache_key"],
                meta["file_path"],
                meta["width"],
                meta["height"],
                meta["orientation"],
                meta["captured_at"],
                meta["captured_ts"],
                meta["camera_summary"],
                meta["gps_lat"],
                meta["gps_lon"],
                meta["phash"],
                meta["dhash"],
                meta["sharpness"],
                meta["thumb_cache_path"],
                meta["preview_cache_path"],
                now_iso,
            ),
        )

    cap_ts = float(meta["captured_ts"])
    if dt_from_ts is not None and cap_ts < dt_from_ts:
        return None, was_cached
    if dt_to_ts is not None and cap_ts > dt_to_ts:
        return None, was_cached

    merged = {**item, **meta}
    merged["primary_path"] = str(primary_path)
    return merged, was_cached


def populate_batch_moments_and_photos(
    conn: Any,
    batch_id: str,
    requested_name: str,
    analyzed_items: list[dict[str, Any]],
    use_gps_grouping: bool,
    cfg: dict[str, Any],
) -> str | None:
    """Cluster analyzed_items into chronological/GPS Moments, stack duplicates, and populate moments + photos tables."""
    if not analyzed_items:
        return None

    clust_cfg = cfg.get("clustering", {})
    analyzed_items.sort(key=lambda x: (x["captured_ts"], x["display_filename"]))

    # Clear any prior partial moments/photos on this batch before repopulating
    conn.execute("DELETE FROM moments WHERE batch_id = ?", (batch_id,))
    conn.execute("DELETE FROM photos WHERE batch_id = ?", (batch_id,))

    gap_sec = float(clust_cfg.get("moment_gap_hours", 3.5)) * 3600.0
    gps_km_limit = float(clust_cfg.get("gps_split_distance_km", 25.0))

    moment_groups: list[list[dict[str, Any]]] = []
    current_group: list[dict[str, Any]] = []

    for photo in analyzed_items:
        if not current_group:
            current_group.append(photo)
            continue
        prev = current_group[-1]
        dt_diff = photo["captured_ts"] - prev["captured_ts"]
        split = dt_diff > gap_sec

        if (
            not split
            and use_gps_grouping
            and photo.get("gps_lat") is not None
            and photo.get("gps_lon") is not None
            and prev.get("gps_lat") is not None
            and prev.get("gps_lon") is not None
        ):
            dist = haversine_km(prev["gps_lat"], prev["gps_lon"], photo["gps_lat"], photo["gps_lon"])
            if dist > gps_km_limit:
                split = True

        if split:
            moment_groups.append(current_group)
            current_group = [photo]
        else:
            current_group.append(photo)

    if current_group:
        moment_groups.append(current_group)

    batch_title = (requested_name or "").strip()
    if not batch_title or batch_title == "Scanning Photo Batch…":
        first_dt = datetime.fromtimestamp(analyzed_items[0]["captured_ts"])
        last_dt = datetime.fromtimestamp(analyzed_items[-1]["captured_ts"])
        if first_dt.strftime("%b %Y") == last_dt.strftime("%b %Y"):
            batch_title = f"{first_dt.strftime('%B %Y')} Print Batch"
        else:
            batch_title = f"{first_dt.strftime('%b %Y')} – {last_dt.strftime('%b %Y')} Print Batch"

    burst_window = float(clust_cfg.get("burst_window_seconds", 60))
    burst_hamming = int(clust_cfg.get("burst_hamming_threshold", 11))
    dup_window = float(clust_cfg.get("exact_dup_window_seconds", 900))
    dup_hamming = int(clust_cfg.get("exact_dup_hamming_threshold", 5))

    first_primary_photo_id: str | None = None

    for idx, m_photos in enumerate(moment_groups):
        moment_id = f"mom_{uuid.uuid4().hex[:12]}"
        start_dt = datetime.fromtimestamp(m_photos[0]["captured_ts"])
        end_dt = datetime.fromtimestamp(m_photos[-1]["captured_ts"])

        if start_dt.date() == end_dt.date():
            date_label = start_dt.strftime("%b %d, %Y")
        elif start_dt.year == end_dt.year and start_dt.month == end_dt.month:
            date_label = f"{start_dt.strftime('%b %d')}–{end_dt.strftime('%d, %Y')}"
        else:
            date_label = f"{start_dt.strftime('%b %d, %Y')} – {end_dt.strftime('%b %d, %Y')}"

        folder_hint = clean_folder_event_label(m_photos[0]["folder_name"])
        if folder_hint:
            title = folder_hint
            subtitle = f"{date_label} · {time_of_day_phrase(start_dt)}"
        else:
            title = f"{date_label}"
            subtitle = time_of_day_phrase(start_dt)

        lats = [p["gps_lat"] for p in m_photos if p.get("gps_lat") is not None]
        lons = [p["gps_lon"] for p in m_photos if p.get("gps_lon") is not None]
        gps_lat = round(sum(lats) / len(lats), 5) if lats else None
        gps_lon = round(sum(lons) / len(lons), 5) if lons else None

        conn.execute(
            """
            INSERT INTO moments (
                id, batch_id, seq_index, title, subtitle, start_ts, end_ts,
                date_label, month_key, gps_center_lat, gps_center_lon
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                moment_id,
                batch_id,
                idx,
                title,
                subtitle,
                m_photos[0]["captured_ts"],
                m_photos[-1]["captured_ts"],
                date_label,
                start_dt.strftime("%Y-%m"),
                gps_lat,
                gps_lon,
            ),
        )

        stacks: list[list[dict[str, Any]]] = []
        for p in m_photos:
            placed = False
            for st_group in reversed(stacks[-4:]):
                anchor = st_group[-1]
                dt_gap = abs(p["captured_ts"] - anchor["captured_ts"])
                dist_p = hex_hamming_distance(p["phash"], anchor["phash"])
                dist_d = hex_hamming_distance(p["dhash"], anchor["dhash"])
                min_dist = min(dist_p, dist_d)
                if (dt_gap <= burst_window and min_dist <= burst_hamming) or (
                    dt_gap <= dup_window and min_dist <= dup_hamming
                ):
                    st_group.append(p)
                    placed = True
                    break
            if not placed:
                stacks.append([p])

        for st_group in stacks:
            stack_id = f"stk_{uuid.uuid4().hex[:12]}"
            stack_size = len(st_group)

            def _frame_quality(cand: dict[str, Any]) -> float:
                mp = (cand["width"] * cand["height"]) / 1_000_000.0
                return float(cand["sharpness"]) * (1.0 + 0.12 * math.log2(mp + 1.0))

            best_frame = max(st_group, key=_frame_quality)

            for p in st_group:
                photo_id = f"pho_{uuid.uuid4().hex[:12]}"
                is_primary = 1 if (p is best_frame) else 0
                if is_primary and first_primary_photo_id is None:
                    first_primary_photo_id = photo_id

                conn.execute(
                    """
                    INSERT INTO photos (
                        id, batch_id, moment_id, stack_id, is_stack_primary, stack_size,
                        stem, display_filename, folder_path, folder_name, primary_path,
                        raw_path, jpeg_path, is_raw_jpeg_pair, width, height, orientation,
                        captured_at, captured_ts, camera_summary, gps_lat, gps_lon,
                        phash, dhash, sharpness, thumb_cache_path, preview_cache_path,
                        status, basket_order, caption, crop_x, crop_y, crop_zoom, preset_override, is_favorite
                    ) VALUES (
                        ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?,
                        'unreviewed', NULL, '', 0.5, 0.5, 1.0, NULL, 0
                    )
                    """,
                    (
                        photo_id,
                        batch_id,
                        moment_id,
                        stack_id,
                        is_primary,
                        stack_size,
                        p["stem"],
                        p["display_filename"],
                        p["folder_path"],
                        p["folder_name"],
                        p["primary_path"],
                        p["raw_path"],
                        p["jpeg_path"],
                        p["is_raw_jpeg_pair"],
                        p["width"],
                        p["height"],
                        p["orientation"],
                        p["captured_at"],
                        p["captured_ts"],
                        p["camera_summary"],
                        p["gps_lat"],
                        p["gps_lon"],
                        p["phash"],
                        p["dhash"],
                        p["sharpness"],
                        p["thumb_cache_path"],
                        p["preview_cache_path"],
                    ),
                )

    conn.execute(
        "UPDATE batches SET name = ?, current_cursor_photo_id = ? WHERE id = ?",
        (batch_title, first_primary_photo_id, batch_id),
    )
    return first_primary_photo_id


def create_and_index_batch(
    name: str,
    source_folders: list[str],
    preset_id: str,
    target_count: int | None = 50,
    date_from: str | None = None,
    date_to: str | None = None,
    folder_filter: str | None = None,
    use_gps_grouping: bool = True,
) -> dict[str, Any]:
    """Synchronous full scan & batch creation (also records the search automatically)."""
    cfg = load_app_config()
    resolved_folders: list[str] = []
    for folder in source_folders:
        p = Path(folder).expanduser().resolve()
        if not p.exists() or not p.is_dir():
            raise ValueError(f"Source folder does not exist or is not a directory: {folder}")
        resolved_folders.append(str(p))

    if not resolved_folders:
        raise ValueError("Please provide at least one valid source folder.")

    upsert_saved_search(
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

    dt_from_ts = datetime.fromisoformat(f"{date_from}T00:00:00").timestamp() if date_from else None
    dt_to_ts = datetime.fromisoformat(f"{date_to}T23:59:59").timestamp() if date_to else None

    now_iso = datetime.now().isoformat(timespec="seconds")
    analyzed_items: list[dict[str, Any]] = []
    cached_hits = 0

    with get_db() as conn:
        for item in logical_files:
            merged, was_cached = analyze_single_logical_item(conn, item, dt_from_ts, dt_to_ts, now_iso)
            if was_cached:
                cached_hits += 1
            if merged is not None:
                analyzed_items.append(merged)

        if not analyzed_items:
            raise ValueError("No photos matched your date or folder filter criteria.")

        batch_id = f"batch_{uuid.uuid4().hex[:12]}"
        conn.execute(
            """
            INSERT INTO batches (
                id, name, source_folders_json, preset_id, target_count,
                date_from, date_to, folder_filter, use_gps_grouping,
                current_stage, current_cursor_photo_id,
                scan_status, scan_total_files, scan_processed_files, scan_cached_hits, scan_current_file,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'triage', NULL, 'completed', ?, ?, ?, '', ?, ?)
            """,
            (
                batch_id,
                (name or "").strip() or "Print Batch",
                json.dumps(resolved_folders),
                preset_id,
                target_count,
                date_from or None,
                date_to or None,
                folder_filter or None,
                1 if use_gps_grouping else 0,
                len(logical_files),
                len(logical_files),
                cached_hits,
                now_iso,
                now_iso,
            ),
        )
        populate_batch_moments_and_photos(conn, batch_id, name, analyzed_items, use_gps_grouping, cfg)

    return get_batch_state(batch_id)


def serialize_photo(row: Any, batch_preset_id: str, cfg: dict[str, Any]) -> dict[str, Any]:
    effective_preset = row["preset_override"] or batch_preset_id
    crop_metrics = compute_crop_box_and_metrics(
        width=row["width"],
        height=row["height"],
        preset_id=effective_preset,
        crop_x=row["crop_x"],
        crop_y=row["crop_y"],
        crop_zoom=row["crop_zoom"],
        cfg=cfg,
    )
    badges = build_photo_badges(row["sharpness"], crop_metrics, cfg=cfg)

    return {
        "id": row["id"],
        "batch_id": row["batch_id"],
        "moment_id": row["moment_id"],
        "stack_id": row["stack_id"],
        "is_stack_primary": bool(row["is_stack_primary"]),
        "stack_size": row["stack_size"],
        "stem": row["stem"],
        "display_filename": row["display_filename"],
        "folder_name": row["folder_name"],
        "folder_path": row["folder_path"],
        "is_raw_jpeg_pair": bool(row["is_raw_jpeg_pair"]),
        "has_raw": bool(row["raw_path"]),
        "width": row["width"],
        "height": row["height"],
        "megapixels": round((row["width"] * row["height"]) / 1_000_000.0, 1),
        "orientation": row["orientation"],
        "captured_at": row["captured_at"],
        "captured_ts": row["captured_ts"],
        "camera_summary": row["camera_summary"],
        "gps_lat": row["gps_lat"],
        "gps_lon": row["gps_lon"],
        "sharpness": row["sharpness"],
        "status": row["status"],
        "basket_order": row["basket_order"],
        "caption": row["caption"],
        "crop_x": row["crop_x"],
        "crop_y": row["crop_y"],
        "crop_zoom": row["crop_zoom"],
        "preset_override": row["preset_override"],
        "effective_preset_id": effective_preset,
        "is_favorite": bool(row["is_favorite"]),
        "thumb_url": f"/api/photos/{row['id']}/image?kind=thumb",
        "preview_url": f"/api/photos/{row['id']}/image?kind=preview",
        "crop_metrics": crop_metrics,
        "badges": badges,
    }


def get_batch_state(batch_id: str) -> dict[str, Any]:
    """Return full hydrated batch state including scan status for instant resume."""
    cfg = load_app_config()
    with get_db() as conn:
        batch_row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if not batch_row:
            raise KeyError(f"Batch not found: {batch_id}")

        moment_rows = conn.execute(
            "SELECT * FROM moments WHERE batch_id = ? ORDER BY seq_index ASC", (batch_id,)
        ).fetchall()
        photo_rows = conn.execute(
            "SELECT * FROM photos WHERE batch_id = ? ORDER BY captured_ts ASC, display_filename ASC",
            (batch_id,),
        ).fetchall()
        undo_count = conn.execute(
            "SELECT COUNT(*) AS cnt FROM decision_history WHERE batch_id = ?", (batch_id,)
        ).fetchone()["cnt"]

    preset_id = batch_row["preset_id"]
    photos = [serialize_photo(r, preset_id, cfg) for r in photo_rows]

    photos_by_moment: dict[str, list[dict[str, Any]]] = {}
    for p in photos:
        photos_by_moment.setdefault(p["moment_id"], []).append(p)

    triage_ids: list[str] = []
    moments_out: list[dict[str, Any]] = []
    month_buckets: dict[str, dict[str, Any]] = {}

    for m in moment_rows:
        m_id = m["id"]
        m_photos = photos_by_moment.get(m_id, [])
        primaries = [p for p in m_photos if p["is_stack_primary"]]
        reviewed = sum(1 for p in primaries if p["status"] != "unreviewed")
        printed = sum(1 for p in m_photos if p["status"] == "print")
        maybes = sum(1 for p in m_photos if p["status"] == "maybe")
        hidden_dups = len(m_photos) - len(primaries)

        for p in primaries:
            triage_ids.append(p["id"])

        moments_out.append(
            {
                "id": m_id,
                "seq_index": m["seq_index"],
                "title": m["title"],
                "subtitle": m["subtitle"],
                "date_label": m["date_label"],
                "month_key": m["month_key"],
                "start_ts": m["start_ts"],
                "end_ts": m["end_ts"],
                "gps_center_lat": m["gps_center_lat"],
                "gps_center_lon": m["gps_center_lon"],
                "total_files": len(m_photos),
                "triage_cards": len(primaries),
                "hidden_duplicates": hidden_dups,
                "reviewed_cards": reviewed,
                "print_count": printed,
                "maybe_count": maybes,
            }
        )

        mb = month_buckets.setdefault(
            m["month_key"],
            {
                "month_key": m["month_key"],
                "label": datetime.strptime(m["month_key"], "%Y-%m").strftime("%b %Y"),
                "total_moments": 0,
                "covered_moments": 0,
                "total_photos": 0,
                "print_count": 0,
                "maybe_count": 0,
            },
        )
        mb["total_moments"] += 1
        if printed > 0:
            mb["covered_moments"] += 1
        mb["total_photos"] += len(primaries)
        mb["print_count"] += printed
        mb["maybe_count"] += maybes

    print_photos = [p for p in photos if p["status"] == "print"]
    print_photos.sort(key=lambda p: (p["basket_order"] if p["basket_order"] is not None else 999999, p["captured_ts"]))

    maybe_photos = [p for p in photos if p["status"] == "maybe"]
    skip_count = sum(1 for p in photos if p["is_stack_primary"] and p["status"] == "skip")
    unreviewed_count = sum(1 for p in photos if p["is_stack_primary"] and p["status"] == "unreviewed")

    cursor_id = batch_row["current_cursor_photo_id"]
    valid_ids = {p["id"] for p in photos}
    if not cursor_id or cursor_id not in valid_ids:
        first_unrev = next(
            (pid for pid in triage_ids if next(p for p in photos if p["id"] == pid)["status"] == "unreviewed"),
            None,
        )
        cursor_id = first_unrev or (triage_ids[0] if triage_ids else None)

    return {
        "batch": {
            "id": batch_row["id"],
            "name": batch_row["name"],
            "source_folders": json.loads(batch_row["source_folders_json"]),
            "preset_id": preset_id,
            "target_count": batch_row["target_count"],
            "date_from": batch_row["date_from"],
            "date_to": batch_row["date_to"],
            "folder_filter": batch_row["folder_filter"],
            "use_gps_grouping": bool(batch_row["use_gps_grouping"]),
            "current_stage": batch_row["current_stage"],
            "current_cursor_photo_id": cursor_id,
            "last_export_dir": batch_row["last_export_dir"],
            "scan_status": batch_row["scan_status"],
            "scan_total_files": batch_row["scan_total_files"],
            "scan_processed_files": batch_row["scan_processed_files"],
            "scan_cached_hits": batch_row["scan_cached_hits"],
            "scan_current_file": batch_row["scan_current_file"],
            "scan_error": batch_row["scan_error"],
            "created_at": batch_row["created_at"],
            "updated_at": batch_row["updated_at"],
            "undo_available": undo_count > 0,
        },
        "stats": {
            "total_logical_photos": len(photos),
            "raw_jpeg_pairs": sum(1 for p in photos if p["is_raw_jpeg_pair"]),
            "total_triage_cards": len(triage_ids),
            "duplicates_stacked": len(photos) - len(triage_ids),
            "print_count": len(print_photos),
            "maybe_count": len(maybe_photos),
            "skip_count": skip_count,
            "unreviewed_count": unreviewed_count,
            "favorite_count": sum(1 for p in photos if p["is_favorite"]),
            "moments_count": len(moments_out),
        },
        "moments": moments_out,
        "story_timeline": sorted(month_buckets.values(), key=lambda x: x["month_key"]),
        "triage_order": triage_ids,
        "basket_order": [p["id"] for p in print_photos],
        "photos": photos,
    }


def list_recent_batches() -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT b.*,
                   (SELECT COUNT(*) FROM photos p WHERE p.batch_id = b.id) AS total_photos,
                   (SELECT COUNT(*) FROM photos p WHERE p.batch_id = b.id AND p.is_stack_primary = 1) AS triage_cards,
                   (SELECT COUNT(*) FROM photos p WHERE p.batch_id = b.id AND p.status = 'print') AS print_count,
                   (SELECT COUNT(*) FROM photos p WHERE p.batch_id = b.id AND p.is_stack_primary = 1 AND p.status != 'unreviewed') AS reviewed_count
            FROM batches b
            ORDER BY b.updated_at DESC
            """
        ).fetchall()

    result: list[dict[str, Any]] = []
    for r in rows:
        result.append(
            {
                "id": r["id"],
                "name": r["name"],
                "source_folders": json.loads(r["source_folders_json"]),
                "preset_id": r["preset_id"],
                "target_count": r["target_count"],
                "current_stage": r["current_stage"],
                "scan_status": r["scan_status"],
                "scan_total_files": r["scan_total_files"],
                "scan_processed_files": r["scan_processed_files"],
                "scan_current_file": r["scan_current_file"],
                "total_photos": r["total_photos"],
                "triage_cards": r["triage_cards"],
                "print_count": r["print_count"],
                "reviewed_count": r["reviewed_count"],
                "last_export_dir": r["last_export_dir"],
                "updated_at": r["updated_at"],
                "created_at": r["created_at"],
            }
        )
    return result
