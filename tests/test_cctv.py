from datetime import datetime, timedelta
from pathlib import Path
import tempfile
import unittest

import cv2

from server import create_app
from vision.junction import CAMERAS, MEDIA, RUNS, metadata
from vision.sync_cctv import align
from vision.model import Detector


class CctvTests(unittest.TestCase):
    def test_alignment_follows_timestamps_not_indices(self):
        start = datetime(2024, 3, 13, 11, 3, 40)
        clocks = [[start + timedelta(milliseconds=k * 100 + offset)
                   for k in range(-i-1, 12)]
                  for i, offset in enumerate((-10, 0, 5, 18))]
        indices, error, spread = align(clocks, start, 3, fps=2)
        self.assertEqual(indices, [[i, i+5, i+10] for i in range(1, 5)])
        self.assertEqual((error, spread), (18, 28))
        with self.assertRaises(ValueError):
            align(clocks, start, 4, fps=2)
        with self.assertRaises(ValueError):
            align(clocks[:3], start, 1)

    def test_four_distinct_movies_share_one_timeline_per_recording(self):
        for run in RUNS:
            data = metadata(run)
            self.assertEqual(len(data["zones"]), 4)
            self.assertLess(data["maxSpreadMs"], 75)
            self.assertEqual(len(set(cam["source"] for cam in data["cameras"])), 4)
            for cam, camera_id in zip(data["cameras"], CAMERAS):
                self.assertEqual(cam["file"], f"isc-{run}-{camera_id}.webm")
                self.assertEqual(cam["source"], f"VisualCamera{camera_id}_Run_{run}.mp4")
                cap = cv2.VideoCapture(str(MEDIA / cam["file"]))
                try:
                    self.assertEqual(cap.get(cv2.CAP_PROP_FPS), data["fps"])
                    self.assertEqual(cap.get(cv2.CAP_PROP_FRAME_COUNT),
                                     data["duration"] * data["fps"])
                    self.assertEqual(cap.read()[1].shape, (data.get("height", 360), data.get("width", 640), 3))
                finally:
                    cap.release()

    def test_real_approaches_and_overlapping_views(self):
        with tempfile.TemporaryDirectory() as folder:
            client = create_app(Path(folder), Detector()).test_client()
            self.assertEqual(client.get("/api/status").json["recordings"], list(RUNS))
            for run, i, lane in [(254, 24, 1), (942, 38, 3)]:
                meta = client.get(f"/api/cctv/{run}").json
                key = f"/api/cctv/{run}/{i}"
                result = client.get(key).json
                self.assertEqual(result, client.get(key).json)
                self.assertEqual(len(result["views"]), 4)
                self.assertEqual(result["ms"], i*500)
                inbound = [d for d, view in enumerate(result["views"])
                           for obj in view if obj["area"] == "inbound"]
                self.assertEqual(inbound, [lane])
                self.assertEqual(client.get(f"/api/cctv/{run}/{meta['duration']*2}").status_code, 400)
            crossing = client.get("/api/cctv/254/33").json
            areas = [item["area"] for view in crossing["views"] for item in view]
            self.assertGreaterEqual(areas.count("junction"), 2)
            self.assertNotIn("inbound", areas)
            self.assertEqual(client.get("/api/history").json, [])
            self.assertEqual(client.get("/api/cctv/999").status_code, 404)
            self.assertEqual(client.get("/assets/cctv/isc-254-1.webm").status_code, 404)
            self.assertEqual(client.get("/assets/hyderabad-traffic.webm").status_code, 404)
            self.assertEqual(client.get("/api/samples").status_code, 404)

