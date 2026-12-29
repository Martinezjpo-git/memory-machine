from __future__ import annotations

import csv
import json
import os
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from PIL import Image
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from .config import DEFAULT_EXPORTS_DIR, load_app_config
from .curation import get_batch_state
from .db import get_db
from .imaging import SRGB_ICC_BYTES, compute_crop_box_and_metrics, open_source_image_readonly


def sanitize_filename_token(text: str, max_len: int = 28) -> str:
    cleaned = re.sub(r"[^\w\s-]", "", text or "").strip()
    cleaned = re.sub(r"[\s_-]+", "_", cleaned)
    if not cleaned:
        return "Moment"
    return cleaned[:max_len].strip("_")


def verify_export_dir_safe(export_dir: Path, source_folders: list[str]) -> None:
    """Strictly guarantee we never write inside or overwrite source photo folders."""
    exp_resolved = export_dir.resolve()
    for src in source_folders:
        src_resolved = Path(src).resolve()
        try:
            common = Path(os.path.commonpath([str(exp_resolved), str(src_resolved)]))
            if common == src_resolved:
                raise ValueError(
                    f"Safety guard: Output folder ({exp_resolved}) cannot be inside source photo folder ({src_resolved}). "
                    "Memory Machine never writes inside your original photo directories."
                )
        except ValueError as exc:
            if "Safety guard:" in str(exc):
                raise
            # Different drives on Windows raise ValueError from commonpath, which means disjoint & safe.


def _draw_wrapped_text(
    c: canvas.Canvas,
    text: str,
    x: float,
    y: float,
    max_width: float,
    font_name: str = "Helvetica",
    font_size: float = 7.5,
    max_lines: int = 2,
    leading: float = 9.5,
) -> float:
    c.setFont(font_name, font_size)
    words = text.split()
    lines: list[str] = []
    cur = ""
    for w in words:
        candidate = f"{cur} {w}".strip()
        if c.stringWidth(candidate, font_name, font_size) <= max_width:
            cur = candidate
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)

    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1][: max(3, len(lines[-1]) - 3)].rstrip() + "..."

    cur_y = y
    for line in lines:
        c.drawString(x, cur_y, line)
        cur_y -= leading
    return cur_y


def generate_contact_sheet_pdf(
    pdf_path: Path,
    batch_name: str,
    preset_label: str,
    exported_items: list[dict[str, Any]],
) -> None:
    """Create a warm, archival-quality printable PDF contact sheet with sequence numbers, dates, and memory notes."""
    page_w, page_h = letter
    c = canvas.Canvas(str(pdf_path), pagesize=letter)
    c.setTitle(f"{batch_name} — Print Contact Sheet")

    cols = 3
    rows = 3
    per_page = cols * rows
    margin_x = 0.55 * inch
    top_header_h = 0.95 * inch
    bottom_margin = 0.5 * inch
    usable_w = page_w - 2 * margin_x
    usable_h = page_h - top_header_h - bottom_margin - 0.35 * inch

    gap_x = 0.22 * inch
    gap_y = 0.24 * inch
    cell_w = (usable_w - gap_x * (cols - 1)) / cols
    cell_h = (usable_h - gap_y * (rows - 1)) / rows

    total_pages = max(1, (len(exported_items) + per_page - 1) // per_page)
    export_date_str = datetime.now().strftime("%B %d, %Y · %H:%M")

    paper_bg = colors.HexColor("#FCFBF8")
    ink_dark = colors.HexColor("#1C1A17")
    ink_muted = colors.HexColor("#6E675F")
    border_warm = colors.HexColor("#E4DDD3")
    badge_bg = colors.HexColor("#2B2623")

    for page_idx in range(total_pages):
        # Warm paper background
        c.setFillColor(paper_bg)
        c.rect(0, 0, page_w, page_h, stroke=0, fill=1)

        # Editorial header
        c.setFillColor(ink_dark)
        c.setFont("Times-Bold", 16)
        c.drawString(margin_x, page_h - 0.55 * inch, batch_name)

        c.setFillColor(ink_muted)
        c.setFont("Helvetica", 8.5)
        summary = f"CONTACT SHEET   ·   {len(exported_items)} PRINTS ({preset_label})   ·   300 DPI sRGB   ·   {export_date_str}"
        c.drawString(margin_x, page_h - 0.74 * inch, summary)

        c.setFont("Helvetica", 8.5)
        c.drawRightString(page_w - margin_x, page_h - 0.55 * inch, f"Page {page_idx + 1} of {total_pages}")

        c.setStrokeColor(border_warm)
        c.setLineWidth(0.75)
        c.line(margin_x, page_h - 0.86 * inch, page_w - margin_x, page_h - 0.86 * inch)

        chunk = exported_items[page_idx * per_page : (page_idx + 1) * per_page]
        grid_top = page_h - top_header_h - 0.15 * inch

        for i, item in enumerate(chunk):
            r = i // cols
            col = i % cols
            x = margin_x + col * (cell_w + gap_x)
            y_top = grid_top - r * (cell_h + gap_y)
            y_bottom = y_top - cell_h

            # Card frame
            c.setFillColor(colors.white)
            c.setStrokeColor(border_warm)
            c.setLineWidth(0.6)
            c.roundRect(x, y_bottom, cell_w, cell_h, 4, stroke=1, fill=1)

            # Image box (upper 66% of cell)
            img_pad = 7
            img_box_w = cell_w - 2 * img_pad
            img_box_h = cell_h * 0.63
            img_box_x = x + img_pad
            img_box_y = y_top - img_pad - img_box_h

            c.setFillColor(colors.HexColor("#F3EFEA"))
            c.rect(img_box_x, img_box_y, img_box_w, img_box_h, stroke=0, fill=1)

            try:
                with Image.open(item["exported_path"]) as pil_im:
                    thumb = pil_im.copy()
                    thumb.thumbnail((560, 560), Image.Resampling.LANCZOS)
                    iw, ih = thumb.size
                    scale = min(img_box_w / max(1.0, float(iw)), img_box_h / max(1.0, float(ih)))
                    draw_w = iw * scale
                    draw_h = ih * scale
                    draw_x = img_box_x + (img_box_w - draw_w) / 2.0
                    draw_y = img_box_y + (img_box_h - draw_h) / 2.0
                    c.drawImage(ImageReader(thumb), draw_x, draw_y, width=draw_w, height=draw_h)
            except Exception:
                pass

            # Sequence number pill
            seq_str = f"#{item['seq_str']}"
            c.setFillColor(badge_bg)
            c.roundRect(img_box_x + 4, img_box_y + img_box_h - 17, 28, 13, 2.5, stroke=0, fill=1)
            c.setFillColor(colors.white)
            c.setFont("Helvetica-Bold", 7.5)
            c.drawCentredString(img_box_x + 18, img_box_y + img_box_h - 13, seq_str)

            # Metadata & Note below thumbnail
            text_y = img_box_y - 12
            c.setFillColor(ink_dark)
            c.setFont("Helvetica-Bold", 8)
            date_and_event = f"{item['captured_date']} · {item['moment_title']}"
            if len(date_and_event) > 36:
                date_and_event = date_and_event[:34] + "…"
            c.drawString(img_box_x, text_y, date_and_event)

            text_y -= 10.5
            c.setFillColor(ink_muted)
            c.setFont("Helvetica", 7)
            spec_line = f"{item['preset_label']}  ·  {item['effective_dpi']} DPI  ·  {item['export_filename']}"
            if len(spec_line) > 44:
                spec_line = spec_line[:42] + "…"
            c.drawString(img_box_x, text_y, spec_line)

            caption = (item.get("caption") or "").strip()
            if caption:
                text_y -= 11.5
                c.setFillColor(colors.HexColor("#3D3731"))
                _draw_wrapped_text(
                    c,
                    f"“{caption}”",
                    img_box_x,
                    text_y,
                    img_box_w,
                    font_name="Times-Italic",
                    font_size=8,
                    max_lines=2,
                    leading=9.5,
                )

        # Footer
        c.setFillColor(ink_muted)
        c.setFont("Helvetica", 7.5)
        c.drawString(
            margin_x,
            0.28 * inch,
            "Personal Print Proof · Original files untouched",
        )
        c.showPage()

    c.save()


def run_batch_export(
    batch_id: str,
    output_dir: str | None = None,
    jpeg_quality: int = 94,
    apply_crop: bool = True,
    include_contact_sheet: bool = True,
    include_csv_manifest: bool = True,
    include_project_backup: bool = True,
    include_favorites_archive: bool = True,
) -> dict[str, Any]:
    """
    Export Print Basket photos as sequential 300-DPI sRGB JPEGs into a clean output folder,
    alongside a printable PDF contact sheet, CSV manifest, Favorites archive, and JSON project backup.
    """
    cfg = load_app_config()
    state = get_batch_state(batch_id)
    batch_info = state["batch"]
    moments_by_id = {m["id"]: m for m in state["moments"]}

    if output_dir and output_dir.strip():
        target_dir = Path(output_dir).expanduser().resolve()
    else:
        slug = sanitize_filename_token(batch_info["name"], max_len=32)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        target_dir = (DEFAULT_EXPORTS_DIR / f"{slug}_{stamp}").resolve()

    verify_export_dir_safe(target_dir, batch_info["source_folders"])

    with get_db() as conn:
        raw_rows = conn.execute(
            """
            SELECT * FROM photos
            WHERE batch_id = ? AND status = 'print'
            ORDER BY COALESCE(basket_order, 999999) ASC, captured_ts ASC, display_filename ASC
            """,
            (batch_id,),
        ).fetchall()

        favorite_rows = conn.execute(
            """
            SELECT * FROM photos
            WHERE batch_id = ? AND (is_favorite = 1 OR status IN ('print', 'maybe'))
            ORDER BY captured_ts ASC
            """,
            (batch_id,),
        ).fetchall()

    if not raw_rows:
        raise ValueError("Your Print Basket is empty. Add at least one photo to Print before exporting.")

    target_dir.mkdir(parents=True, exist_ok=True)
    prints_dir = target_dir / "Prints"
    prints_dir.mkdir(parents=True, exist_ok=True)

    quality = max(80, min(98, int(jpeg_quality)))
    exported_items: list[dict[str, Any]] = []

    for seq_num, row in enumerate(raw_rows, start=1):
        seq_str = f"{seq_num:03d}"
        src_path = Path(row["primary_path"])
        img, _, _ = open_source_image_readonly(src_path, for_full_export=True)

        effective_preset = row["preset_override"] or batch_info["preset_id"]
        crop_info = compute_crop_box_and_metrics(
            width=img.width,
            height=img.height,
            preset_id=effective_preset,
            crop_x=row["crop_x"],
            crop_y=row["crop_y"],
            crop_zoom=row["crop_zoom"],
            cfg=cfg,
        )

        if apply_crop and effective_preset != "original":
            box = crop_info["crop_px"]
            img = img.crop((box["left"], box["top"], box["right"], box["bottom"]))

        cap_date = row["captured_at"][:10]
        moment = moments_by_id.get(row["moment_id"], {})
        moment_title = moment.get("title") or row["folder_name"]
        event_token = sanitize_filename_token(moment_title, max_len=24)

        export_filename = f"{seq_str}_{cap_date}_{event_token}.jpg"
        out_file = prints_dir / export_filename

        img.save(
            out_file,
            format="JPEG",
            quality=quality,
            subsampling=0,
            optimize=True,
            dpi=(300, 300),
            icc_profile=SRGB_ICC_BYTES,
        )

        exported_items.append(
            {
                "sequence": seq_num,
                "seq_str": seq_str,
                "photo_id": row["id"],
                "export_filename": export_filename,
                "exported_path": str(out_file),
                "captured_at": row["captured_at"],
                "captured_date": cap_date,
                "moment_title": moment_title,
                "preset_id": effective_preset,
                "preset_label": crop_info["preset_label"],
                "effective_dpi": crop_info["effective_dpi"],
                "output_width": img.width,
                "output_height": img.height,
                "caption": row["caption"] or "",
                "is_favorite": bool(row["is_favorite"]),
                "original_primary_path": row["primary_path"],
                "original_raw_path": row["raw_path"] or "",
            }
        )

    artifacts: dict[str, str] = {"prints_folder": str(prints_dir)}

    if include_contact_sheet:
        pdf_path = target_dir / "Contact_Sheet.pdf"
        presets_cfg = {p["id"]: p["label"] for p in cfg.get("print_presets", [])}
        preset_label = presets_cfg.get(batch_info["preset_id"], batch_info["preset_id"])
        generate_contact_sheet_pdf(pdf_path, batch_info["name"], preset_label, exported_items)
        artifacts["contact_sheet_pdf"] = str(pdf_path)

    if include_csv_manifest:
        csv_path = target_dir / "Print_Manifest.csv"
        with open(csv_path, "w", newline="", encoding="utf-8") as fh:
            writer = csv.writer(fh)
            writer.writerow(
                [
                    "Sequence",
                    "Export_Filename",
                    "Captured_Date",
                    "Captured_Timestamp",
                    "Moment",
                    "Print_Size",
                    "Output_Pixels",
                    "Effective_DPI",
                    "Caption_Note",
                    "Is_Favorite",
                    "Original_Source_Path",
                    "Original_RAW_Path",
                ]
            )
            for item in exported_items:
                writer.writerow(
                    [
                        item["seq_str"],
                        item["export_filename"],
                        item["captured_date"],
                        item["captured_at"],
                        item["moment_title"],
                        item["preset_label"],
                        f"{item['output_width']}x{item['output_height']}",
                        item["effective_dpi"],
                        item["caption"],
                        "Yes" if item["is_favorite"] else "No",
                        item["original_primary_path"],
                        item["original_raw_path"],
                    ]
                )
        artifacts["csv_manifest"] = str(csv_path)

    if include_favorites_archive:
        fav_path = target_dir / "Archive_Favorites.json"
        fav_payload = {
            "batch_name": batch_info["name"],
            "exported_at": datetime.now().isoformat(timespec="seconds"),
            "favorites_and_shortlist": [
                {
                    "display_filename": r["display_filename"],
                    "status": r["status"],
                    "is_favorite": bool(r["is_favorite"]),
                    "captured_at": r["captured_at"],
                    "caption": r["caption"],
                    "primary_path": r["primary_path"],
                    "raw_path": r["raw_path"],
                }
                for r in favorite_rows
            ],
        }
        with open(fav_path, "w", encoding="utf-8") as fh:
            json.dump(fav_payload, fh, indent=2)
        artifacts["favorites_archive_json"] = str(fav_path)

    if include_project_backup:
        backup_path = target_dir / "Project_Backup.json"
        backup_payload = {
            "app": "Memory Machine",
            "version": "1.0.0",
            "exported_at": datetime.now().isoformat(timespec="seconds"),
            "batch": batch_info,
            "stats": state["stats"],
            "moments": state["moments"],
            "exported_prints": exported_items,
            "all_curation_decisions": [
                {
                    "display_filename": p["display_filename"],
                    "folder_path": p["folder_path"],
                    "captured_at": p["captured_at"],
                    "status": p["status"],
                    "basket_order": p["basket_order"],
                    "caption": p["caption"],
                    "crop_x": p["crop_x"],
                    "crop_y": p["crop_y"],
                    "crop_zoom": p["crop_zoom"],
                    "preset_override": p["preset_override"],
                    "is_favorite": p["is_favorite"],
                }
                for p in state["photos"]
            ],
        }
        with open(backup_path, "w", encoding="utf-8") as fh:
            json.dump(backup_payload, fh, indent=2)
        artifacts["project_backup_json"] = str(backup_path)

    now_iso = datetime.now().isoformat(timespec="seconds")
    with get_db() as conn:
        conn.execute(
            "UPDATE batches SET last_export_dir = ?, current_stage = 'export', updated_at = ? WHERE id = ?",
            (str(target_dir), now_iso, batch_id),
        )

    return {
        "export_dir": str(target_dir),
        "exported_count": len(exported_items),
        "jpeg_quality": quality,
        "dpi": 300,
        "color_space": "sRGB",
        "artifacts": artifacts,
        "items": exported_items,
    }
