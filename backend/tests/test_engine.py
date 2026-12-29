from __future__ import annotations

import hashlib
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from backend.app.config import SAMPLE_PHOTOS_DIR
from backend.app.main import app


def snapshot_folder_integrity(folder: Path) -> dict[str, tuple[str, int]]:
    snap: dict[str, tuple[str, int]] = {}
    for p in sorted(folder.rglob("*")):
        if p.is_file():
            digest = hashlib.sha256(p.read_bytes()).hexdigest()
            snap[str(p)] = (digest, p.stat().st_mtime_ns)
    return snap


def test_full_curation_and_export_readonly(tmp_path: Path) -> None:
    before_snap = snapshot_folder_integrity(SAMPLE_PHOTOS_DIR)
    assert len(before_snap) >= 15

    with TestClient(app) as client:
        cfg_res = client.get("/api/config")
        assert cfg_res.status_code == 200
        assert cfg_res.json()["paths"]["has_sample_photos"] is True

        # Create batch with 8x10 gallery preset
        create_res = client.post(
            "/api/batches",
            json={
                "name": "Test Archival Print Run",
                "source_folders": [str(SAMPLE_PHOTOS_DIR)],
                "preset_id": "8x10",
                "target_count": 24,
                "use_gps_grouping": True,
            },
        )
        assert create_res.status_code == 200, create_res.text
        state = create_res.json()
        batch_id = state["batch"]["id"]

        # Verify RAW+JPEG pairing & burst duplicate stacking
        assert state["stats"]["raw_jpeg_pairs"] == 2
        assert state["stats"]["duplicates_stacked"] >= 3
        assert state["stats"]["moments_count"] == 4

        # Verify badges trigger appropriately across sample photos
        all_badge_kinds = {b["kind"] for p in state["photos"] for b in p["badges"]}
        assert "low_res" in all_badge_kinds
        assert "blur" in all_badge_kinds
        assert "heavy_crop" in all_badge_kinds

        # Triage decisions + Undo
        triage_ids = state["triage_order"]
        p0, p1, p2 = triage_ids[0], triage_ids[1], triage_ids[2]

        r1 = client.post(
            f"/api/batches/{batch_id}/decide",
            json={"photo_id": p0, "status": "print", "next_cursor_photo_id": p1},
        )
        assert r1.status_code == 200
        assert r1.json()["photo"]["status"] == "print"

        r2 = client.post(
            f"/api/batches/{batch_id}/decide",
            json={"photo_id": p1, "status": "maybe", "next_cursor_photo_id": p2},
        )
        assert r2.status_code == 200

        r3 = client.post(
            f"/api/batches/{batch_id}/decide",
            json={"photo_id": p2, "status": "skip", "next_cursor_photo_id": p2},
        )
        assert r3.status_code == 200

        # Undo last skip -> restores p2 to unreviewed
        undo_res = client.post(f"/api/batches/{batch_id}/undo")
        assert undo_res.status_code == 200
        assert undo_res.json()["photo"]["id"] == p2
        assert undo_res.json()["photo"]["status"] == "unreviewed"

        # Add p2 to print with custom caption, crop shift, and square override
        client.post(f"/api/batches/{batch_id}/decide", json={"photo_id": p2, "status": "print"})
        patch_res = client.patch(
            f"/api/photos/{p2}",
            json={
                "caption": "Morning sun through the iron glasshouse",
                "crop_x": 0.42,
                "crop_y": 0.55,
                "preset_override": "square",
                "is_favorite": True,
            },
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["photo"]["crop_metrics"]["preset_id"] == "square"

        # Reorder basket: p2 first, then p0
        reord = client.post(f"/api/batches/{batch_id}/reorder-basket", json={"photo_ids": [p2, p0]})
        assert reord.status_code == 200

        # Safety guard: forbid exporting inside source_folders
        bad_exp = client.post(
            f"/api/batches/{batch_id}/export",
            json={"output_dir": str(SAMPLE_PHOTOS_DIR / "illegal_sub")},
        )
        assert bad_exp.status_code == 400

        # Valid export to clean tmp_path
        out_dir = tmp_path / "clean_print_export"
        exp_res = client.post(
            f"/api/batches/{batch_id}/export",
            json={"output_dir": str(out_dir), "jpeg_quality": 94, "apply_crop": True},
        )
        assert exp_res.status_code == 200, exp_res.text
        exp_data = exp_res.json()
        assert exp_data["exported_count"] == 2
        assert (out_dir / "Contact_Sheet.pdf").exists()
        assert (out_dir / "Print_Manifest.csv").exists()
        assert (out_dir / "Project_Backup.json").exists()
        assert (out_dir / "Archive_Favorites.json").exists()

        first_jpg = Path(exp_data["items"][0]["exported_path"])
        assert first_jpg.name.startswith("001_")
        with Image.open(first_jpg) as exported_im:
            # Square override -> 1:1 dimensions, 300 DPI metadata, sRGB ICC embedded
            assert abs(exported_im.width - exported_im.height) <= 2
            assert exported_im.info.get("dpi") == (300, 300)
            assert exported_im.info.get("icc_profile") is not None

        # Clean up test batch from DB
        client.delete(f"/api/batches/{batch_id}")

    # Verify 100% read-only integrity on source_folders (zero byte or mtime mutations!)
    after_snap = snapshot_folder_integrity(SAMPLE_PHOTOS_DIR)
    assert before_snap == after_snap


def test_live_scanner_pause_resume_stop_and_saved_searches() -> None:
    import time

    with TestClient(app) as client:
        # 1. Start a live paced scan so we can inspect current_file, pause, and resume
        start_res = client.post(
            "/api/batches/scan",
            json={
                "name": "Cornwall Live Scan Test",
                "source_folders": [str(SAMPLE_PHOTOS_DIR)],
                "preset_id": "4x6",
                "target_count": 24,
                "folder_filter": "Cornwall",
                "use_gps_grouping": True,
                "pace_ms": 90,
            },
        )
        assert start_res.status_code == 200, start_res.text
        scan_info = start_res.json()["scan"]
        batch_id = scan_info["batch_id"]
        assert scan_info["total_files"] >= 5
        assert scan_info["current_file"] != ""

        # Verify search was automatically saved in saved_searches
        searches_res = client.get("/api/saved-searches")
        assert searches_res.status_code == 200
        searches = searches_res.json()["searches"]
        assert any("Cornwall" in s["label"] or s["folder_filter"] == "Cornwall" for s in searches)

        # Pause scan mid-way
        time.sleep(0.14)
        pause_res = client.post(f"/api/batches/{batch_id}/scan/pause")
        assert pause_res.status_code == 200
        paused_state = pause_res.json()
        assert paused_state["scan_status"] in ("paused", "completed")

        if paused_state["scan_status"] == "paused":
            # Resume scan and wait for completion
            res_scan = client.post(f"/api/batches/{batch_id}/scan/resume")
            assert res_scan.status_code == 200

        for _ in range(40):
            prog = client.get(f"/api/batches/{batch_id}/scan").json()
            if prog["scan_status"] == "completed":
                break
            time.sleep(0.08)
        assert prog["scan_status"] == "completed"

        # 2. Test app_state persistence (draft setup + saved quick queries)
        st_res = client.patch(
            "/api/app-state",
            json={"saved_quick_queries": ["harbor", "RAW"], "basket_group_by": "moments"},
        )
        assert st_res.status_code == 200
        loaded_st = client.get("/api/app-state").json()["state"]
        assert "harbor" in loaded_st["saved_quick_queries"]
        assert loaded_st["basket_group_by"] == "moments"

        # 3. Test Stop & Keep Partial scan
        stop_start = client.post(
            "/api/batches/scan",
            json={
                "name": "Partial Stop Test",
                "source_folders": [str(SAMPLE_PHOTOS_DIR)],
                "preset_id": "5x7",
                "target_count": 50,
                "pace_ms": 80,
            },
        ).json()["scan"]
        stop_batch_id = stop_start["batch_id"]
        time.sleep(0.22)
        stopped = client.post(
            f"/api/batches/{stop_batch_id}/scan/stop",
            json={"keep_partial": True},
        )
        assert stopped.status_code == 200
        assert stopped.json()["scan_status"] in ("stopped", "completed")
        partial_hydrated = client.get(f"/api/batches/{stop_batch_id}")
        assert partial_hydrated.status_code == 200
        assert len(partial_hydrated.json()["photos"]) >= 1

        # Cleanup test batches
        client.delete(f"/api/batches/{batch_id}")
        client.delete(f"/api/batches/{stop_batch_id}")
