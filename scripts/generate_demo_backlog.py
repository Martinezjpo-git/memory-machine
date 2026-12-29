from __future__ import annotations

import os
from datetime import datetime
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SEEDS_DIR = PROJECT_ROOT / "assets" / "demo_seeds"
OUT_ROOT = PROJECT_ROOT / "sample_photos"


def build_exif_bytes(dt_str: str, make: str, model: str) -> bytes:
    im = Image.new("RGB", (8, 8))
    exif = im.getexif()
    exif[271] = make  # Make
    exif[272] = model  # Model
    exif[306] = dt_str  # DateTime
    exif[36867] = dt_str  # DateTimeOriginal
    exif[36868] = dt_str  # DateTimeDigitized
    return exif.tobytes()


def set_file_mtime(path: Path, dt_str: str) -> None:
    dt = datetime.strptime(dt_str, "%Y:%m:%d %H:%M:%S")
    ts = dt.timestamp()
    os.utime(path, (ts, ts))


def crop_box_rel(img: Image.Image, x0: float, y0: float, x1: float, y1: float, target_size: tuple[int, int]) -> Image.Image:
    w, h = img.size
    cropped = img.crop((int(w * x0), int(h * y0), int(w * x1), int(h * y1)))
    return cropped.resize(target_size, Image.Resampling.LANCZOS)


def load_seed(name: str) -> Image.Image:
    p = SEEDS_DIR / f"{name}.jpg"
    if p.exists():
        with Image.open(p) as im:
            return im.convert("RGB")
    # Fallback procedural gradient if seed missing
    im = Image.new("RGB", (2400, 1600), (215, 195, 170))
    return im


def save_jpeg_with_exif(
    img: Image.Image,
    out_path: Path,
    dt_str: str,
    make: str = "FUJIFILM",
    model: str = "X100VI",
    quality: int = 93,
) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    exif_bytes = build_exif_bytes(dt_str, make, model)
    img.save(out_path, format="JPEG", quality=quality, exif=exif_bytes)
    set_file_mtime(out_path, dt_str)


def save_raw_sidecar_tiff(img: Image.Image, out_path: Path, dt_str: str, make: str = "SONY", model: str = "ILCE-7M4") -> None:
    """Save a valid TIFF-container RAW/DNG file so both rawpy fallback and Pillow read it cleanly."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    exif_bytes = build_exif_bytes(dt_str, make, model)
    img.save(out_path, format="TIFF", exif=exif_bytes)
    set_file_mtime(out_path, dt_str)


def generate_backlog() -> None:
    glasshouse = load_seed("glasshouse")
    cafe = load_seed("cafe")
    coastal = load_seed("coastal")
    harbor = load_seed("harbor")
    cabin = load_seed("cabin")

    # 1. May 2026: Botanical Glasshouse Walk (RAW+JPG pair, burst duplicate, portrait crop, legacy low-res phone shot)
    may_dir = OUT_ROOT / "2026-05_Botanical_Conservatory"
    g_hero = glasshouse.resize((3300, 2200), Image.Resampling.LANCZOS)
    save_jpeg_with_exif(g_hero, may_dir / "DSC0101.JPG", "2026:05:16 15:24:10", "SONY", "ILCE-7C")
    save_raw_sidecar_tiff(g_hero, may_dir / "DSC0101.ARW", "2026:05:16 15:24:10", "SONY", "ILCE-7C")

    # Near-duplicate burst shot 2s later (slightly shifted & softer so DSC0101 wins stack primary)
    g_dup = crop_box_rel(glasshouse, 0.015, 0.015, 0.995, 0.995, (3300, 2200)).filter(ImageFilter.GaussianBlur(1.4))
    save_jpeg_with_exif(g_dup, may_dir / "DSC0102.JPG", "2026:05:16 15:24:12", "SONY", "ILCE-7C")

    # Crisp portrait framing inside conservatory
    g_port = crop_box_rel(glasshouse, 0.22, 0.02, 0.78, 0.98, (2200, 3100))
    save_jpeg_with_exif(g_port, may_dir / "DSC0109.JPG", "2026:05:16 15:48:33", "SONY", "ILCE-7C")

    # Low-resolution chat-forwarded phone photo (triggers gentle "Low res for ..." warning)
    g_lowres = crop_box_rel(glasshouse, 0.08, 0.12, 0.92, 0.88, (880, 620))
    save_jpeg_with_exif(g_lowres, may_dir / "IMG_0115_shared.JPG", "2026:05:16 16:10:05", "Apple", "iPhone SE")

    # 2. July 2026: Cornwall Coast Trip — Moment A (Morning Cafe) & Moment B (Golden Hour Cliff + Dusk Harbor)
    july_dir = OUT_ROOT / "2026-07_Cornwall_Coast_Trip"

    c_main = cafe.resize((2400, 3200), Image.Resampling.LANCZOS)
    save_jpeg_with_exif(c_main, july_dir / "L1004201.JPG", "2026:07:18 09:14:20", "Leica", "Q3")

    # Burst duplicate 2s later with camera shake
    c_blur_dup = crop_box_rel(cafe, 0.01, 0.01, 0.99, 0.99, (2400, 3200)).filter(ImageFilter.GaussianBlur(3.2))
    save_jpeg_with_exif(c_blur_dup, july_dir / "L1004202.JPG", "2026:07:18 09:14:22", "Leica", "Q3")

    # Overhead detail of map & espresso cups
    c_detail = crop_box_rel(cafe, 0.08, 0.30, 0.94, 0.90, (2800, 2200))
    save_jpeg_with_exif(c_detail, july_dir / "L1004210.JPG", "2026:07:18 09:36:45", "Leica", "Q3")

    # 9 hours later -> New Moment! Golden Hour Coastal Path (3-shot burst stack + panoramic vista)
    k_1 = coastal.resize((3600, 2400), Image.Resampling.LANCZOS)
    k_2 = crop_box_rel(coastal, 0.012, 0.01, 0.992, 0.99, (3600, 2400)).filter(ImageFilter.GaussianBlur(0.9))
    k_3 = crop_box_rel(coastal, 0.02, 0.018, 0.995, 0.995, (3600, 2400)).filter(ImageFilter.GaussianBlur(1.8))
    save_jpeg_with_exif(k_1, july_dir / "DSC0440.JPG", "2026:07:18 18:42:10", "FUJIFILM", "X-T5")
    save_jpeg_with_exif(k_2, july_dir / "DSC0441.JPG", "2026:07:18 18:42:11", "FUJIFILM", "X-T5")
    save_jpeg_with_exif(k_3, july_dir / "DSC0442.JPG", "2026:07:18 18:42:13", "FUJIFILM", "X-T5")

    # Wide 2.5:1 panorama (triggers "Heavy crop needed" on 4x6 / 5x7 / 8x10 / Square)
    k_pano = crop_box_rel(coastal, 0.0, 0.22, 1.0, 0.76, (3600, 1400))
    save_jpeg_with_exif(k_pano, july_dir / "DSC0455_panorama.JPG", "2026:07:18 19:05:40", "FUJIFILM", "X-T5")

    # Dusk Harbor (within 1.5h of cliff walk -> same evening session, RAW+JPEG pair + handheld blurry shot)
    h_main = harbor.resize((3200, 2400), Image.Resampling.LANCZOS)
    save_jpeg_with_exif(h_main, july_dir / "DSC0480.JPG", "2026:07:18 20:28:15", "Nikon", "Zf")
    save_raw_sidecar_tiff(h_main, july_dir / "DSC0480.NEF", "2026:07:18 20:28:15", "Nikon", "Zf")

    # Standalone motion-blurred night frame (triggers "Likely blurry" badge)
    h_shaky = ImageEnhance.Brightness(harbor.resize((2800, 2100))).enhance(0.92).filter(
        ImageFilter.GaussianBlur(5.5)
    )
    save_jpeg_with_exif(h_shaky, july_dir / "DSC0486_night_handheld.JPG", "2026:07:18 20:44:50", "Nikon", "Zf")

    # 3. October 2026: Autumn Larch Cabin Weekend (creates an Aug–Sep story gap on timeline!)
    oct_dir = OUT_ROOT / "2026-10_Autumn_Cabin_Weekend"
    a_main = cabin.resize((3600, 2400), Image.Resampling.LANCZOS)
    save_jpeg_with_exif(a_main, oct_dir / "GF0801.JPG", "2026:10:11 07:45:00", "FUJIFILM", "GFX100S II")

    # Standalone DNG RAW file (dock & canoe reflection crop)
    a_dock = crop_box_rel(cabin, 0.18, 0.25, 0.96, 0.98, (3000, 2200))
    save_raw_sidecar_tiff(a_dock, oct_dir / "GF0805.DNG", "2026:10:11 08:12:30", "FUJIFILM", "GFX100S II")

    # Vertical A-frame portrait PNG
    a_vert = crop_box_rel(cabin, 0.16, 0.02, 0.72, 0.96, (2200, 3000))
    png_path = oct_dir / "GF0812.PNG"
    a_vert.save(png_path, format="PNG")
    set_file_mtime(png_path, "2026:10:11 08:40:15")

    print(f"Generated sample photo backlog in {OUT_ROOT}")


if __name__ == "__main__":
    generate_backlog()
