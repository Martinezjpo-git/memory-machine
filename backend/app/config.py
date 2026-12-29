from __future__ import annotations

import json
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = PROJECT_ROOT / "config" / "print_presets.json"
DATA_DIR = PROJECT_ROOT / "data"
DB_PATH = DATA_DIR / "memory_machine.db"
CACHE_DIR = DATA_DIR / "cache"
THUMB_CACHE_DIR = CACHE_DIR / "thumbs"
PREVIEW_CACHE_DIR = CACHE_DIR / "previews"
DEFAULT_EXPORTS_DIR = PROJECT_ROOT / "exports"
SAMPLE_PHOTOS_DIR = PROJECT_ROOT / "sample_photos"


def ensure_runtime_dirs() -> None:
    for directory in (DATA_DIR, THUMB_CACHE_DIR, PREVIEW_CACHE_DIR, DEFAULT_EXPORTS_DIR):
        directory.mkdir(parents=True, exist_ok=True)


def load_app_config() -> dict[str, Any]:
    with open(CONFIG_PATH, "r", encoding="utf-8") as fh:
        cfg = json.load(fh)
    return cfg


def get_preset_map(cfg: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    config = cfg or load_app_config()
    presets = {p["id"]: p for p in config.get("print_presets", [])}
    presets["original"] = {
        "id": "original",
        "label": "Original Ratio",
        "subtitle": "Uncropped (6″ short edge)",
        "width_in": 9.0,
        "height_in": 6.0,
        "aspect_ratio": None,
        "auto_rotate_to_photo": True,
        "recommended_dpi": 300,
        "min_safe_dpi": 180,
    }
    return presets


def get_supported_extension_sets(cfg: dict[str, Any] | None = None) -> tuple[set[str], set[str], set[str]]:
    config = cfg or load_app_config()
    ext_cfg = config.get("supported_extensions", {})
    standard = {e.lower() for e in ext_cfg.get("standard", [])}
    heif = {e.lower() for e in ext_cfg.get("heif", [])}
    raw = {e.lower() for e in ext_cfg.get("raw", [])}
    return standard, heif, raw
