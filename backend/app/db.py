from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from typing import Iterator

from .config import DB_PATH, ensure_runtime_dirs

SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS file_cache (
    cache_key TEXT PRIMARY KEY,
    file_path TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    orientation TEXT NOT NULL,
    captured_at TEXT,
    captured_ts REAL NOT NULL,
    camera_summary TEXT,
    gps_lat REAL,
    gps_lon REAL,
    phash TEXT NOT NULL,
    dhash TEXT NOT NULL,
    sharpness REAL NOT NULL,
    thumb_cache_path TEXT NOT NULL,
    preview_cache_path TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source_folders_json TEXT NOT NULL,
    preset_id TEXT NOT NULL,
    target_count INTEGER,
    date_from TEXT,
    date_to TEXT,
    folder_filter TEXT,
    use_gps_grouping INTEGER NOT NULL DEFAULT 1,
    current_stage TEXT NOT NULL DEFAULT 'triage',
    current_cursor_photo_id TEXT,
    last_export_dir TEXT,
    scan_status TEXT NOT NULL DEFAULT 'completed',
    scan_total_files INTEGER NOT NULL DEFAULT 0,
    scan_processed_files INTEGER NOT NULL DEFAULT 0,
    scan_cached_hits INTEGER NOT NULL DEFAULT 0,
    scan_current_file TEXT NOT NULL DEFAULT '',
    scan_error TEXT,
    scan_pending_json TEXT,
    scan_analyzed_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_searches (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    signature TEXT NOT NULL UNIQUE,
    source_folders_json TEXT NOT NULL,
    preset_id TEXT NOT NULL,
    target_count INTEGER,
    date_from TEXT,
    date_to TEXT,
    folder_filter TEXT,
    use_gps_grouping INTEGER NOT NULL DEFAULT 1,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    run_count INTEGER NOT NULL DEFAULT 1,
    last_used_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_searches_used ON saved_searches(is_pinned DESC, last_used_at DESC);

CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS moments (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    seq_index INTEGER NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL,
    start_ts REAL NOT NULL,
    end_ts REAL NOT NULL,
    date_label TEXT NOT NULL,
    month_key TEXT NOT NULL,
    gps_center_lat REAL,
    gps_center_lon REAL
);

CREATE INDEX IF NOT EXISTS idx_moments_batch ON moments(batch_id, seq_index);

CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    moment_id TEXT NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
    stack_id TEXT NOT NULL,
    is_stack_primary INTEGER NOT NULL DEFAULT 1,
    stack_size INTEGER NOT NULL DEFAULT 1,
    stem TEXT NOT NULL,
    display_filename TEXT NOT NULL,
    folder_path TEXT NOT NULL,
    folder_name TEXT NOT NULL,
    primary_path TEXT NOT NULL,
    raw_path TEXT,
    jpeg_path TEXT,
    is_raw_jpeg_pair INTEGER NOT NULL DEFAULT 0,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    orientation TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    captured_ts REAL NOT NULL,
    camera_summary TEXT,
    gps_lat REAL,
    gps_lon REAL,
    phash TEXT NOT NULL,
    dhash TEXT NOT NULL,
    sharpness REAL NOT NULL,
    thumb_cache_path TEXT NOT NULL,
    preview_cache_path TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unreviewed',
    basket_order INTEGER,
    caption TEXT NOT NULL DEFAULT '',
    crop_x REAL NOT NULL DEFAULT 0.5,
    crop_y REAL NOT NULL DEFAULT 0.5,
    crop_zoom REAL NOT NULL DEFAULT 1.0,
    preset_override TEXT,
    is_favorite INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_photos_batch ON photos(batch_id, captured_ts);
CREATE INDEX IF NOT EXISTS idx_photos_stack ON photos(batch_id, stack_id);
CREATE INDEX IF NOT EXISTS idx_photos_status ON photos(batch_id, status, basket_order);

CREATE TABLE IF NOT EXISTS decision_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    photo_id TEXT NOT NULL,
    prev_status TEXT NOT NULL,
    new_status TEXT NOT NULL,
    prev_basket_order INTEGER,
    prev_cursor_photo_id TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_history_batch ON decision_history(batch_id, id DESC);
"""

BATCH_MIGRATION_COLUMNS = [
    ("scan_status", "TEXT NOT NULL DEFAULT 'completed'"),
    ("scan_total_files", "INTEGER NOT NULL DEFAULT 0"),
    ("scan_processed_files", "INTEGER NOT NULL DEFAULT 0"),
    ("scan_cached_hits", "INTEGER NOT NULL DEFAULT 0"),
    ("scan_current_file", "TEXT NOT NULL DEFAULT ''"),
    ("scan_error", "TEXT"),
    ("scan_pending_json", "TEXT"),
    ("scan_analyzed_json", "TEXT"),
]


def init_db() -> None:
    ensure_runtime_dirs()
    with sqlite3.connect(DB_PATH) as conn:
        conn.executescript(SCHEMA_SQL)
        existing_cols = {
            row[1] for row in conn.execute("PRAGMA table_info(batches)").fetchall()
        }
        for col_name, col_def in BATCH_MIGRATION_COLUMNS:
            if col_name not in existing_cols:
                conn.execute(f"ALTER TABLE batches ADD COLUMN {col_name} {col_def}")
        # Any batch left in 'scanning' from an abrupt power-off becomes 'paused' so it can be resumed cleanly!
        conn.execute(
            "UPDATE batches SET scan_status = 'paused' WHERE scan_status IN ('discovering', 'scanning')"
        )
        conn.commit()


@contextmanager
def get_db() -> Iterator[sqlite3.Connection]:
    ensure_runtime_dirs()
    conn = sqlite3.connect(DB_PATH, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
