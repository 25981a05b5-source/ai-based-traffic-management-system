from pathlib import Path
import json
import tempfile
import unittest

import cv2
import numpy as np

from backend.server import create_app
from backend.vision.model import Detector
from backend.vision.road import SETUP, VIDEO, Road, locate


class Fake:
    def boxes(self, frame):
        return [([20, 40, 20, 20], .9, 2), ([120, 40, 20, 20], .9, 3), ([60, 0, 9, 9], .9, 2), ([20, 40, 20, 20], .1, 2)]


LANES = dict(title="t", place="p", source="s", width=160, height=96,
             road=[[0, 30], [160, 30], [160, 96], [0, 96]], dividers=[[[80, 30], [80, 96]]])


class RoadTests(unittest.TestCase):
    def test_only_vehicles_on_the_road_get_a_lane(self):
        found = locate(Fake().boxes(None), LANES)
        self.assertEqual([(f["label"], f["lane"]) for f in found], [("Car", 1), ("Motorbike", 2)])

    def test_service_reads_a_recording_and_reports_a_missing_one(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            video, setup = folder/"reference.mp4", folder/"reference.json"
            setup.write_text(json.dumps(LANES))
            client = create_app(folder, Fake(), Road(video, setup)).test_client()
            self.assertEqual(client.get("/api/road").status_code, 404)
            self.assertEqual(client.get("/assets/cctv/reference.mp4").status_code, 404)
            writer = cv2.VideoWriter(str(video), cv2.VideoWriter_fourcc(*"mp4v"), 10, (160, 96))
            for _ in range(25):
                writer.write(np.zeros((96, 160, 3), np.uint8))
            writer.release()
            info = client.get("/api/road").json
            self.assertEqual((info["samples"], info["rate"]), (5, 2))
            result = client.get("/api/road/4").json
            self.assertEqual((result["ms"], len(result["objects"])), (2000, 2))
            self.assertEqual(client.get("/api/road/5").status_code, 400)
            with client.get("/assets/cctv/reference.mp4", headers={"Range": "bytes=0-31"}) as res:
                self.assertEqual((res.status_code, len(res.data)), (206, 32))
            self.assertEqual(client.get("/assets/cctv/other.mp4").status_code, 404)

    @unittest.skipUnless(VIDEO.exists(), "the reference video is not in the repository")
    def test_reference_video_finds_traffic_in_every_lane(self):
        road = Road(VIDEO, SETUP)
        self.assertEqual(road.metadata()["samples"], 20)
        lanes = [o["lane"] for i in (0, 9) for o in road.read(i, Detector())["objects"]]
        self.assertGreater(len(lanes), 20)
        self.assertEqual(set(lanes), {1, 2, 3})


if __name__ == "__main__":
    unittest.main()
