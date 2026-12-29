from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any

import exifread
import imagehash
import numpy as np
import rawpy
from PIL import Image, ImageCms, ImageOps

try:
    import pillow_heif

    pillow_heif.register_heif_opener()
except Exception:
    pass

from .config import (
    PREVIEW_CACHE_DIR,
    THUMB_CACHE_DIR,
    get_preset_map,
    get_supported_extension_sets,
    load_app_config,
)

SRGB_PROFILE = ImageCms.createProfile("sRGB")
SRGB_ICC_BYTES = ImageCms.ImageCmsProfile(SRGB_PROFILE).tobytes()


def convert_to_srgb(img: Image.Image) -> Image.Image:
    """Convert an image with an embedded ICC profile (e.g., Display P3 / AdobeRGB) to sRGB."""
    icc = img.info.get("icc_profile")
    if icc:
        try:
            src_profile = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            out_mode = "RGB"
            if img.mode == "RGBA":
                bg = Image.new("RGB", img.size, (255, 255, 255))
                bg.paste(img, mask=img.split()[3])
                img = bg
            converted = ImageCms.profileToProfile(img, src_profile, SRGB_PROFILE, outputMode=out_mode)
            if converted is not None:
                return converted
        except Exception:
            pass

    if img.mode == "RGBA":
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[3])
        return bg
    if img.mode != "RGB":
        return img.convert("RGB")
    return img


def _ratio_to_float(val: Any) -> float:
    if hasattr(val, "num") and hasattr(val, "den"):
        return float(val.num) / float(val.den) if val.den else 0.0
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val)
    if "/" in s:
        n, d = s.split("/", 1)
        return float(n) / float(d) if float(d) else 0.0
    return float(s)


def _dms_to_decimal(values: Any, ref: str) -> float | None:
    try:
        deg = _ratio_to_float(values[0])
        minutes = _ratio_to_float(values[1])
        seconds = _ratio_to_float(values[2])
        dec = deg + (minutes / 60.0) + (seconds / 3600.0)
        if ref.strip().upper() in ("S", "W"):
            dec = -dec
        return round(dec, 6)
    except Exception:
        return None


def _parse_exif_datetime(raw_str: str | None) -> datetime | None:
    if not raw_str:
        return None
    cleaned = raw_str.strip().rstrip("\x00")
    for fmt in (
        "%Y:%m:%d %H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
        "%Y:%m:%d %H:%M:%S%z",
        "%Y-%m-%dT%H:%M:%S%z",
    ):
        try:
            dt = datetime.strptime(cleaned[:19], fmt[:17] if "%z" in fmt else fmt)
            return dt
        except Exception:
            continue
    return None


def extract_exif_metadata(path: Path) -> dict[str, Any]:
    """Read-only EXIF extraction via ExifRead, Pillow EXIF fallback, optional exiftool, and mtime fallback."""
    dt: datetime | None = None
    make = ""
    model = ""
    focal = ""
    fstop = ""
    gps_lat: float | None = None
    gps_lon: float | None = None

    try:
        with open(path, "rb") as fh:
            tags = exifread.process_file(fh, details=False)
        for tag_name in ("EXIF DateTimeOriginal", "EXIF DateTimeDigitized", "Image DateTime"):
            if tag_name in tags:
                dt = _parse_exif_datetime(str(tags[tag_name]))
                if dt:
                    break
        if "Image Make" in tags:
            make = str(tags["Image Make"]).strip()
        if "Image Model" in tags:
            model = str(tags["Image Model"]).strip()
        if "EXIF FocalLength" in tags:
            fl = _ratio_to_float(tags["EXIF FocalLength"].values[0])
            if fl > 0:
                focal = f"{int(round(fl))}mm"
        if "EXIF FNumber" in tags:
            fn = _ratio_to_float(tags["EXIF FNumber"].values[0])
            if fn > 0:
                fstop = f"f/{fn:.1f}".rstrip("0").rstrip(".")
        if "GPS GPSLatitude" in tags and "GPS GPSLatitudeRef" in tags:
            gps_lat = _dms_to_decimal(tags["GPS GPSLatitude"].values, str(tags["GPS GPSLatitudeRef"]))
        if "GPS GPSLongitude" in tags and "GPS GPSLongitudeRef" in tags:
            gps_lon = _dms_to_decimal(tags["GPS GPSLongitude"].values, str(tags["GPS GPSLongitudeRef"]))
    except Exception:
        pass

    if dt is None:
        try:
            with Image.open(path) as pil_img:
                exif = pil_img.getexif()
                if exif:
                    # 36867 = DateTimeOriginal, 36868 = DateTimeDigitized, 306 = DateTime
                    for code in (36867, 36868, 306):
                        val = exif.get(code)
                        if val:
                            dt = _parse_exif_datetime(str(val))
                            if dt:
                                break
                    if not make and exif.get(271):
                        make = str(exif.get(271)).strip()
                    if not model and exif.get(272):
                        model = str(exif.get(272)).strip()
        except Exception:
            pass

    if dt is None and shutil.which("exiftool"):
        try:
            proc = subprocess.run(
                ["exiftool", "-j", "-DateTimeOriginal", "-CreateDate", "-Make", "-Model", "-n", str(path)],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout:
                items = json.loads(proc.stdout)
                if items:
                    item = items[0]
                    dt = _parse_exif_datetime(item.get("DateTimeOriginal") or item.get("CreateDate"))
                    make = make or str(item.get("Make", "")).strip()
                    model = model or str(item.get("Model", "")).strip()
        except Exception:
            pass

    if dt is None:
        mtime = os.stat(path).st_mtime
        dt = datetime.fromtimestamp(mtime)

    camera_parts: list[str] = []
    if model:
        if make and not model.lower().startswith(make.lower()):
            camera_parts.append(f"{make} {model}")
        else:
            camera_parts.append(model)
    elif make:
        camera_parts.append(make)
    lens_bits = " ".join(x for x in (focal, fstop) if x)
    if lens_bits:
        camera_parts.append(lens_bits)

    return {
        "captured_at": dt.isoformat(timespec="seconds"),
        "captured_ts": float(dt.timestamp()),
        "camera_summary": " · ".join(camera_parts) if camera_parts else None,
        "gps_lat": gps_lat,
        "gps_lon": gps_lon,
    }


def open_source_image_readonly(path: Path, for_full_export: bool = False) -> tuple[Image.Image, int, int]:
    """
    Strictly read-only image loader supporting JPEG/PNG/TIFF/WebP/HEIC and RAW (via rawpy).
    Returns (srgb_oriented_pil_image, true_width, true_height).
    """
    _, _, raw_exts = get_supported_extension_sets()
    ext = path.suffix.lower()

    if ext in raw_exts:
        try:
            with rawpy.imread(str(path)) as raw:
                raw_w = int(getattr(raw.sizes, "width", 0) or 0)
                raw_h = int(getattr(raw.sizes, "height", 0) or 0)
                flip = int(getattr(raw.sizes, "flip", 0) or 0)
                if flip in (5, 6):  # 90 / 270 degree sensor orientation
                    raw_w, raw_h = raw_h, raw_w

                if not for_full_export:
                    try:
                        thumb = raw.extract_thumb()
                        if thumb.format == rawpy.ThumbFormat.JPEG:
                            img = Image.open(io.BytesIO(thumb.data))
                            img.load()
                            img = ImageOps.exif_transpose(img)
                            img = convert_to_srgb(img)
                            if max(img.size) >= 640:
                                true_w = raw_w if raw_w > 0 else img.width
                                true_h = raw_h if raw_h > 0 else img.height
                                # Ensure orientation alignment between sensor dims and thumb dims
                                if (img.width > img.height) != (true_w > true_h):
                                    true_w, true_h = true_h, true_w
                                return img, true_w, true_h
                        elif thumb.format == rawpy.ThumbFormat.BITMAP:
                            img = Image.fromarray(thumb.data)
                            img = convert_to_srgb(img)
                            if max(img.size) >= 640:
                                true_w = raw_w if raw_w > 0 else img.width
                                true_h = raw_h if raw_h > 0 else img.height
                                return img, true_w, true_h
                    except Exception:
                        pass

                rgb = raw.postprocess(
                    use_camera_wb=True,
                    half_size=not for_full_export,
                    no_auto_bright=False,
                    output_bps=8,
                )
                img = Image.fromarray(rgb)
                img = convert_to_srgb(img)
                true_w = img.width if for_full_export else (raw_w or img.width * 2)
                true_h = img.height if for_full_export else (raw_h or img.height * 2)
                if (img.width > img.height) != (true_w > true_h):
                    true_w, true_h = true_h, true_w
                return img, true_w, true_h
        except Exception:
            # Fallback for TIFF/DNG containers readable directly by Pillow
            pass

    with Image.open(path) as src:
        src.load()
        oriented = ImageOps.exif_transpose(src)
        srgb = convert_to_srgb(oriented)
        return srgb, srgb.width, srgb.height


def compute_laplacian_sharpness(img: Image.Image) -> float:
    """Compute resolution-normalized 2D discrete Laplacian variance sharpness score."""
    gray = img.convert("L")
    max_dim = max(gray.width, gray.height)
    if max_dim > 900:
        scale = 900.0 / float(max_dim)
        new_size = (max(8, int(round(gray.width * scale))), max(8, int(round(gray.height * scale))))
        gray = gray.resize(new_size, Image.Resampling.BILINEAR)
    arr = np.asarray(gray, dtype=np.float64)
    if arr.shape[0] < 4 or arr.shape[1] < 4:
        return 100.0
    lap = (
        -4.0 * arr[1:-1, 1:-1]
        + arr[:-2, 1:-1]
        + arr[2:, 1:-1]
        + arr[1:-1, :-2]
        + arr[1:-1, 2:]
    )
    return round(float(np.var(lap)), 2)


def classify_orientation(width: int, height: int) -> str:
    ratio = width / max(1.0, float(height))
    if 0.96 <= ratio <= 1.04:
        return "square"
    return "landscape" if width > height else "portrait"


def analyze_and_cache_file(path: Path) -> dict[str, Any]:
    """
    Analyze a source photo file strictly read-only, write preview & thumb JPEGs to local cache dir,
    and return metadata dictionary ready for SQLite `file_cache`.
    """
    stat = os.stat(path)
    canonical = str(path.resolve())
    raw_key = f"{canonical}|{stat.st_mtime_ns}|{stat.st_size}"
    digest = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()[:28]

    thumb_path = THUMB_CACHE_DIR / f"{digest}_thumb.jpg"
    preview_path = PREVIEW_CACHE_DIR / f"{digest}_prev.jpg"

    img, true_w, true_h = open_source_image_readonly(path, for_full_export=False)
    exif_meta = extract_exif_metadata(path)

    sharpness = compute_laplacian_sharpness(img)
    phash = str(imagehash.phash(img))
    dhash = str(imagehash.dhash(img))
    orientation = classify_orientation(true_w, true_h)

    if not preview_path.exists():
        prev = img.copy()
        prev.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
        prev.save(preview_path, format="JPEG", quality=87, optimize=True, icc_profile=SRGB_ICC_BYTES)

    if not thumb_path.exists():
        thumb = img.copy()
        thumb.thumbnail((520, 520), Image.Resampling.LANCZOS)
        thumb.save(thumb_path, format="JPEG", quality=82, optimize=True, icc_profile=SRGB_ICC_BYTES)

    return {
        "cache_key": raw_key,
        "file_path": canonical,
        "width": true_w,
        "height": true_h,
        "orientation": orientation,
        "captured_at": exif_meta["captured_at"],
        "captured_ts": exif_meta["captured_ts"],
        "camera_summary": exif_meta["camera_summary"],
        "gps_lat": exif_meta["gps_lat"],
        "gps_lon": exif_meta["gps_lon"],
        "phash": phash,
        "dhash": dhash,
        "sharpness": sharpness,
        "thumb_cache_path": str(thumb_path),
        "preview_cache_path": str(preview_path),
    }


def compute_crop_box_and_metrics(
    width: int,
    height: int,
    preset_id: str,
    crop_x: float = 0.5,
    crop_y: float = 0.5,
    crop_zoom: float = 1.0,
    cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Compute exact pixel & normalized crop frame plus print-readiness metrics and gentle warnings.
    `crop_x` and `crop_y` represent the center of the crop box in normalized [0..1] image coordinates,
    automatically clamped so the crop rectangle never goes outside the image bounds.
    """
    config = cfg or load_app_config()
    presets = get_preset_map(config)
    preset = presets.get(preset_id) or presets["4x6"]
    q_cfg = config.get("quality_thresholds", {})

    w_in = float(preset["width_in"])
    h_in = float(preset["height_in"])
    auto_rot = bool(preset.get("auto_rotate_to_photo", True))
    aspect = preset.get("aspect_ratio")

    is_portrait = height > width
    if auto_rot:
        if is_portrait:
            target_w_in, target_h_in = min(w_in, h_in), max(w_in, h_in)
        else:
            target_w_in, target_h_in = max(w_in, h_in), min(w_in, h_in)
    else:
        target_w_in, target_h_in = w_in, h_in

    if aspect is None:
        target_ratio = width / max(1.0, float(height))
    else:
        target_ratio = target_w_in / max(0.1, target_h_in)

    img_ratio = width / max(1.0, float(height))
    zoom = max(1.0, min(2.5, float(crop_zoom or 1.0)))

    # Maximum unzoomed box fitting target_ratio inside (width, height)
    if img_ratio > target_ratio:
        base_crop_h = float(height)
        base_crop_w = base_crop_h * target_ratio
    else:
        base_crop_w = float(width)
        base_crop_h = base_crop_w / target_ratio

    area_loss_unzoomed = max(0.0, 1.0 - (base_crop_w * base_crop_h) / max(1.0, float(width * height)))

    crop_w = base_crop_w / zoom
    crop_h = base_crop_h / zoom

    half_w = crop_w / 2.0
    half_h = crop_h / 2.0

    cx = max(half_w, min(width - half_w, float(crop_x) * width))
    cy = max(half_h, min(height - half_h, float(crop_y) * height))

    left = max(0, int(round(cx - half_w)))
    top = max(0, int(round(cy - half_h)))
    right = min(width, int(round(left + crop_w)))
    bottom = min(height, int(round(top + crop_h)))

    px_w = max(1, right - left)
    px_h = max(1, bottom - top)

    effective_dpi = min(px_w / max(0.1, target_w_in), px_h / max(0.1, target_h_in))

    return {
        "preset_id": preset["id"],
        "preset_label": preset["label"],
        "target_width_in": round(target_w_in, 2),
        "target_height_in": round(target_h_in, 2),
        "target_aspect": round(target_ratio, 4),
        "crop_px": {"left": left, "top": top, "right": right, "bottom": bottom, "width": px_w, "height": px_h},
        "crop_norm": {
            "x": round(left / max(1.0, float(width)), 5),
            "y": round(top / max(1.0, float(height)), 5),
            "w": round(px_w / max(1.0, float(width)), 5),
            "h": round(px_h / max(1.0, float(height)), 5),
            "center_x": round(cx / max(1.0, float(width)), 5),
            "center_y": round(cy / max(1.0, float(height)), 5),
        },
        "effective_dpi": int(round(effective_dpi)),
        "recommended_dpi": int(preset.get("recommended_dpi", 300)),
        "min_safe_dpi": int(preset.get("min_safe_dpi", 180)),
        "area_trimmed_pct": int(round(area_loss_unzoomed * 100)),
        "heavy_crop_needed": area_loss_unzoomed > float(q_cfg.get("heavy_crop_area_loss_ratio", 0.22)),
        "low_res": effective_dpi < float(preset.get("min_safe_dpi", 180)),
    }


def build_photo_badges(sharpness: float, crop_metrics: dict[str, Any], cfg: dict[str, Any] | None = None) -> list[dict[str, str]]:
    """Return ONLY gentle, actionable print warnings that truly matter."""
    config = cfg or load_app_config()
    q_cfg = config.get("quality_thresholds", {})
    blur_min = float(q_cfg.get("blur_laplacian_min", 65.0))

    badges: list[dict[str, str]] = []
    if crop_metrics["low_res"]:
        badges.append(
            {
                "kind": "low_res",
                "severity": "warn",
                "label": f"Low res for {crop_metrics['preset_label']}",
                "detail": f"~{crop_metrics['effective_dpi']} DPI (min {crop_metrics['min_safe_dpi']} DPI recommended)",
            }
        )
    if sharpness < blur_min:
        badges.append(
            {
                "kind": "blur",
                "severity": "warn",
                "label": "Likely blurry",
                "detail": f"Soft focus / motion score ({int(round(sharpness))})",
            }
        )
    if crop_metrics["heavy_crop_needed"]:
        badges.append(
            {
                "kind": "heavy_crop",
                "severity": "info",
                "label": "Heavy crop needed",
                "detail": f"{crop_metrics['area_trimmed_pct']}% trimmed to fit {crop_metrics['preset_label']}",
            }
        )
    return badges
