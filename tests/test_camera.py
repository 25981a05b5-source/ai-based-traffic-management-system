import base64
import json
from pathlib import Path
import re
import tempfile
import unittest

import cv2
import numpy as np

from backend.server import create_app
from backend.vision.model import MODELS, Detector, combine, roof
from backend.vision.tracker import Tracker
from backend.vision.tiles import assemble


class MockDetector:
    threshold = [0, .9, .55, .55]
    label = 0
    confidence = .91
    x = 12

    def boxes(self, frame):
        return [([self.x, 8, 54, 66], self.confidence, 2)]

    def classify(self, image, lit=False):
        return np.eye(4)[self.label]


FRAME = np.zeros((120, 200, 3), np.uint8)


class CameraTests(unittest.TestCase):
    def test_frontend_pages_load_their_assets_without_exposing_backend_files(self):
        with tempfile.TemporaryDirectory() as folder:
            client = create_app(Path(folder), MockDetector()).test_client()
            for page in ("/", "/index.html", "/camera.html", "/tracking.html"):
                with client.get(page) as response:
                    self.assertEqual(response.status_code, 200, page)
                    html = response.get_data(as_text=True)
                for asset in re.findall(r'(?:src|href)="([^"]+\.(?:js|css|svg))"', html):
                    with client.get("/" + asset) as response:
                        self.assertEqual(response.status_code, 200, asset)
            for private in ("/backend/server.py", "/backend/cctv/reference.json", "/models/responders.npz"):
                self.assertEqual(client.get(private).status_code, 404, private)

    def test_models_load_and_predict(self):
        detector = Detector()
        self.assertEqual(detector.head["weights"].shape, (2560, 4))
        self.assertEqual(detector.head["roof_weights"].shape, (1280, 4))
        self.assertEqual(len(detector.threshold), 4)
        self.assertAlmostEqual(float(sum(detector.classify(FRAME))), 1., places=5)
        self.assertFalse(detector.boxes(FRAME))

    def test_responder_colours_without_a_responder_roof_do_not_alert(self):
        # Body features say ambulance. Only the roof features differ.
        weights = np.zeros((2560, 4)); weights[0, 1] = 12
        top = np.zeros((1280, 4)); top[0, 1] = top[1, 0] = 12
        head = dict(weights=weights, bias=np.zeros(4), roof_weights=top,
                    roof_bias=np.zeros(4), roof_threshold=.3)
        features = np.zeros((2, 2560)); features[:, 0] = 1
        features[0, 1280] = features[1, 1281] = 1
        siren, plain = combine(features, head)
        self.assertEqual(int(siren.argmax()), 1)
        self.assertEqual(plain.tolist(), [1, 0, 0, 0])
        self.assertEqual(roof(FRAME).shape[:2], (50, 200))

    def test_all_services_need_three_matching_samples_and_emit_once(self):
        for label in (1, 2, 3):
            detector = MockDetector()
            detector.label = label
            tracker = Tracker()
            self.assertFalse(tracker.process(FRAME, detector, 0)["events"])
            second = tracker.process(FRAME, detector, 1)
            self.assertFalse(second["events"])
            self.assertEqual(second["objects"][0]["label"], "Car")
            self.assertEqual(tracker.process(FRAME, detector, 2)["events"][0]["kind"], label+5)
            self.assertFalse(tracker.process(FRAME, detector, 3)["events"])

    def test_lit_siren_lights_settle_an_unsure_match(self):
        def play(centre, scores):
            frame = FRAME.copy()
            frame[8:16, 14:64] = (40, 60, 255)
            frame[8:16, 14:64:5] = centre
            detector = MockDetector()
            detector.classify = lambda image, lit=False: np.array(scores)
            tracker = Tracker()
            return [e["kind"] for t in range(3) for e in tracker.process(frame, detector, t)["events"] if e["type"] == "ems"]
        lamp, paint, unsure = (90, 220, 255), (40, 60, 255), [.5, .1, .39, .01]
        self.assertEqual(play(lamp, unsure), [7])
        self.assertEqual(play(paint, unsure), [])
        self.assertEqual(play(lamp, [.8, .1, .1, 0]), [])

    def test_label_change_misses_and_weak_detection(self):
        detector = MockDetector()
        tracker = Tracker()
        detector.confidence = .22
        self.assertFalse(tracker.process(FRAME, detector, 0)["objects"])
        detector.confidence = .9
        for t, label in [(1,1), (2,3), (4,3)]:
            detector.label = label
            self.assertFalse(tracker.process(FRAME, detector, t)["events"])
        detector.confidence = .25
        self.assertFalse(tracker.process(FRAME, detector, 5)["events"])

    def test_stationary_once_and_late_upgrade(self):
        detector = MockDetector()
        tracker = Tracker()
        for t in range(4):
            result = tracker.process(FRAME, detector, t)
            self.assertEqual(result["waiting"], int(t>=2))
            self.assertEqual(len(result["events"]), int(t==2))
        detector.label = 2
        tracker.process(FRAME, detector, 4)
        tracker.process(FRAME, detector, 5)
        result = tracker.process(FRAME, detector, 6)
        self.assertTrue(result["events"][0]["upgrade"])
        self.assertEqual(result["events"][0]["track"], 1)

    def test_moving_vehicle_is_not_waiting(self):
        detector = MockDetector()
        tracker = Tracker()
        for t in range(6):
            detector.x += 9
            result = tracker.process(FRAME, detector, t)
            self.assertEqual(result["waiting"], 0)
            self.assertFalse(result["events"])

    def test_reassemble_quadrants(self):
        y, x = np.mgrid[0:128,0:128]
        img = np.stack((y,x,x+y),axis=-1).astype(np.uint8)
        parts = [p for row in np.vsplit(img, 2) for p in np.hsplit(row, 2)]
        rebuilt = next(assemble([parts[i] for i in (3, 0, 2, 1)], False))
        self.assertTrue(np.array_equal(img, rebuilt))

    def test_live_tracking_uses_elapsed_time_without_saving_runs(self):
        with tempfile.TemporaryDirectory() as folder:
            client = create_app(Path(folder), MockDetector()).test_client()
            headers = {"Origin": "http://localhost", "X-FlowPilot": "1"}
            jpeg = cv2.imencode(".jpg", FRAME)[1].tobytes()
            url = "/api/track?run=" + "a"*32
            def send(i, ms):
                return client.post(f"{url}&t={i}&ms={ms}", headers=headers,
                                   content_type="image/jpeg", data=jpeg)
            self.assertEqual(send(0, -1).status_code, 400)
            self.assertEqual(send(0, 0).status_code, 200)
            self.assertEqual(send(0, 1).status_code, 409)
            for i in range(1, 5):
                result = send(i, i*500).json
                self.assertEqual(result["waiting"], int(i == 4))
                self.assertEqual(result["objects"][0]["id"], 1)
                self.assertEqual(result["objects"][0]["vehicle"], "Car")
                self.assertNotIn("events", result)
            self.assertEqual(send(5, 1300).status_code, 409)
            self.assertEqual(send(5, 3500).json["waiting"], 0)
            self.assertEqual(client.get("/api/history").json, [])
            with client.get("/tracking.html") as res:
                self.assertEqual(res.status_code, 200)

    def test_live_confirmation_takes_three_samples(self):
        detector = MockDetector()
        detector.label = 1
        tracker = Tracker()
        first = tracker.process(FRAME, detector, 0)
        self.assertTrue(first["objects"][0]["pending"])
        self.assertFalse(tracker.process(FRAME, detector, .5)["objects"][0]["emergency"])
        later = tracker.process(FRAME, detector, 1)
        self.assertTrue(later["objects"][0]["emergency"])
        self.assertEqual(later["objects"][0]["seconds"], 1)

    def test_browser_weights_match_the_trained_model(self):
        browser = json.loads((MODELS/"responders.json").read_text())
        with np.load(MODELS/"responders.npz", allow_pickle=False) as head:
            for name in head.files:
                value = browser[name]
                if isinstance(value, str):
                    value = np.frombuffer(base64.b64decode(value), "<f4").reshape(head[name].shape)
                np.testing.assert_array_equal(np.asarray(value), head[name])

    def test_api_isolation_retry_and_privacy(self):
        with tempfile.TemporaryDirectory() as folder:
            app = create_app(Path(folder), MockDetector())
            client = app.test_client()
            headers = {"Origin":"http://localhost", "X-FlowPilot":"1"}
            data = cv2.imencode(".jpg", FRAME)[1].tobytes()
            url = "/api/frame?run=" + "b"*32 + "&lane=2&t="
            def send(t):
                return client.post(url+str(t), headers=headers, content_type="image/jpeg", data=data)
            self.assertEqual(client.post(url+"0").status_code, 403)
            self.assertEqual(client.get("/server.py").status_code, 404)
            self.assertEqual(client.get("/api/status", headers={"Host":"outside.test"}).status_code, 400)
            self.assertEqual(send(1).status_code, 409)
            self.assertEqual(send(0).json, send(0).json)
            self.assertEqual(send(1).json["waiting"], 0)
            self.assertEqual(send(2).json["waiting"], 1)
            self.assertEqual(client.get("/api/history").json[0]["peak"], 1)
            self.assertEqual([p.name for p in Path(folder).iterdir()], ["history.sqlite3"])
            data = b"not a frame"
            self.assertEqual(send(3).status_code, 400)


if __name__ == "__main__":
    unittest.main()

