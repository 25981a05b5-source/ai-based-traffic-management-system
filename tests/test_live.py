from contextlib import closing
from pathlib import Path
import base64
import sqlite3
import tempfile
import unittest

import cv2

from backend.live import Signal, parse_source
from backend.server import create_app
from tests.test_camera import FRAME, MockDetector

HEADERS = {"Origin": "http://localhost", "X-FlowPilot": "1"}


def play(signal, seconds, queues, ems=None):
    out = []
    for t in range(*seconds):
        command = signal.step(t, queues, ems or {})
        if command:
            out.append((t, command))
    return out


class SignalTests(unittest.TestCase):
    def test_longest_queue_first_with_green_matched_to_it(self):
        signal = Signal(range(4))
        self.assertEqual(play(signal, (0, 4), {0: 1, 1: 10, 2: 5, 3: 7}), [(2, "Turn East green")])
        self.assertEqual(signal.length, 22)
        # East clears. It keeps green for its queue, then amber, all red and the next longest.
        self.assertEqual(play(signal, (4, 31), {0: 1, 1: 0, 2: 5, 3: 7}),
                         [(24, "Turn East amber"), (27, "Turn all roads red"), (29, "Turn West green")])

    def test_never_more_than_one_green_and_limits_hold(self):
        signal, started = Signal(range(4)), None
        for t in range(600):
            command = signal.step(t, {0: 9, 1: 9, 2: 9, 3: 9}, {}) or ""
            self.assertLessEqual(sum(s != "red" for s in signal.states()), 1)
            if command.endswith("green"):
                started = t
            if command.endswith("amber"):
                self.assertTrue(8 <= t - started <= 45)

    def test_small_queue_is_not_starved(self):
        signal, served = Signal(range(2)), []
        for t in range(300):
            if signal.step(t, {0: 30, 1: 1}, {}) == "Turn East green":
                served.append(t)
        self.assertGreaterEqual(len(served), 2)

    def test_emergency_goes_next_and_cannot_hold_forever(self):
        signal = Signal(range(4))
        play(signal, (0, 4), {0: 9})
        out = play(signal, (4, 15), {0: 9}, {2: "Ambulance"})
        self.assertEqual(out, [(7, "Turn North amber"), (10, "Turn all roads red"), (12, "Turn South green")])
        self.assertEqual(signal.reason, "Ambulance detected on South")
        out = play(signal, (15, 200), {0: 9, 2: 1}, {2: "Ambulance"})
        self.assertIn("Turn North green", [c for _, c in out])

    def test_emergency_out_of_view_while_clearing_still_gets_green(self):
        signal = Signal(range(4))
        play(signal, (0, 8), {0: 9})
        self.assertEqual(signal.step(8, {0: 9}, {2: "Ambulance"}), "Turn North amber")
        out = play(signal, (9, 60), {0: 9})
        self.assertEqual(out[1], (13, "Turn South green"))
        self.assertEqual([c for _, c in out if c == "Turn South green"], ["Turn South green"])  # once only

    def test_sources_hide_camera_passwords(self):
        kind, value, label = parse_source("rtsp://admin:secret@10.0.0.5:554/live?key=1")
        self.assertEqual((kind, label), ("stream", "IP camera rtsp://10.0.0.5:554"))
        self.assertIn("secret", value)
        self.assertEqual(parse_source("0")[:2], ("webcam", 0))
        with self.assertRaises(ValueError):
            parse_source("missing.mp4")


class LiveTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.app = create_app(Path(self.folder.name), MockDetector())
        self.live = self.app.extensions["live"]
        self.addCleanup(self.live.stop)
        self.client = self.app.test_client()

    def send(self, **data):
        return self.client.post("/api/live/reading", json=data, headers=HEADERS)

    def test_sensor_data_reaches_the_signal_and_database(self):
        self.assertEqual(self.send(road="East", waiting=4).status_code, 409)
        self.assertEqual(self.client.post("/api/live/start", json={"East": "sensor"}).status_code, 403)
        self.live.start({"North": "sensor", "East": "sensor"}, threaded=False)
        self.assertEqual(self.send(road="East", vehicles=6, waiting=4, emergency="Ambulance").status_code, 200)
        self.assertEqual(self.send(road="North", waiting=2).status_code, 200)
        for bad in (dict(road="Up", waiting=1), dict(road="East"), dict(road="East", waiting=-1),
                    dict(road="East", vehicles=1, waiting=2), dict(road="East", waiting=1, emergency="Taxi")):
            self.assertEqual(self.send(**bad).status_code, 400)
        base = self.live.roads[1]["stamp"]
        for t in range(4):
            self.live.cycle(base + t)
        state = self.client.get("/api/live").json
        self.assertEqual(state["signal"]["states"]["East"], "green")
        self.assertEqual(state["signal"]["reason"], "Ambulance detected on East")
        self.assertEqual(state["saved"], {"readings": 2, "signals": 1})  # each reading once
        with closing(sqlite3.connect(self.live.db)) as con:
            rows = con.execute("SELECT road,vehicles,waiting,emergency FROM live_readings ORDER BY road").fetchall()
        self.assertEqual(rows, [("East", 6, 4, "Ambulance"), ("North", 2, 2, None)])
        self.assertEqual(self.client.get("/api/live/signals").json[0]["command"], "Turn East green")
        self.assertIn("East,6,4", self.client.get("/api/live/readings.csv").text)
        self.assertEqual(self.client.get("/api/live/other").status_code, 404)

    def test_silent_road_still_gets_a_turn(self):
        self.live.start({"North": "sensor", "East": "sensor"}, threaded=False)
        self.send(road="North", waiting=9)
        base, greens = self.live.roads[0]["stamp"], []
        for t in range(120):
            self.live.roads[0]["stamp"] = base + t
            self.live.cycle(base + t)
            if self.live.signal.phase == "green":
                greens.append(self.live.signal.road)
        self.assertEqual(set(greens), {0, 1})

    def test_stop_and_restart_close_the_session(self):
        self.live.start({"North": "sensor"}, threaded=False)
        self.live.start({"West": "sensor"}, threaded=False)
        self.live.stop()
        rows = self.client.get("/api/live/sessions").json
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(r["ended"] for r in rows))
        self.assertFalse(self.client.get("/api/live").json["running"])


class HostedTests(unittest.TestCase):
    def app(self, password="a-long-password"):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        app = create_app(Path(folder.name), MockDetector(), hosted=dict(hosts=["demo.test"], password=password))
        self.addCleanup(app.extensions["live"].stop)
        return app

    def test_live_mode_needs_the_password(self):
        client = self.app().test_client()
        base = dict(base_url="https://demo.test")
        self.assertEqual(client.get("/", **base).status_code, 200)
        self.assertTrue(client.get("/api/status", **base).json["hosted"])
        self.assertEqual(client.get("/", base_url="https://other.test").status_code, 400)
        for path in ("/live.html", "/api/live", "/api/live/readings.csv", "/api/live/picture/North"):
            self.assertEqual(client.get(path, **base).status_code, 401)
            self.assertEqual(client.get(path, auth=("x", "wrong"), **base).status_code, 401)
        self.assertEqual(client.get("/api/live", auth=("x", "a-long-password"), **base).status_code, 200)
        self.assertEqual(self.app(None).test_client().get("/api/live", **base).status_code, 503)

    def test_browser_pictures_behind_the_https_proxy(self):
        app = self.app()
        client = app.test_client()
        token = base64.b64encode(b"x:a-long-password").decode()
        headers = {"Origin": "https://demo.test", "X-FlowPilot": "1", "X-Forwarded-Proto": "https",
                   "Host": "demo.test", "Authorization": "Basic " + token}
        def start(source):
            return client.post("/api/live/start", json={"North": source}, headers=headers)
        for blocked in ("0", "C:/Windows/video.mp4", "/etc/passwd"):
            self.assertEqual(start(blocked).status_code, 400)
        self.assertEqual(start("browser").status_code, 200)
        jpeg = cv2.imencode(".jpg", FRAME)[1].tobytes()
        def send(road):
            return client.post("/api/live/frame?road=" + road, data=jpeg, content_type="image/jpeg", headers=headers)
        self.assertEqual(send("North").status_code, 200)
        self.assertEqual(send("East").status_code, 409)
        live = app.extensions["live"]
        live.watch(0)
        self.assertEqual(live.snapshot()["roads"][0]["vehicles"], 1)
        self.assertEqual(client.post("/api/live/stop", json={}, headers={**headers, "Origin": "https://evil.test"}).status_code, 403)


if __name__ == "__main__":
    unittest.main()
