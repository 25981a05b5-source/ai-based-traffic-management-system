"""Live mode: read up to four road cameras, choose the signal and save everything in SQLite.

The signal output is a recommendation. Nothing here drives a physical traffic light.
"""
from contextlib import closing
from datetime import datetime
import json
from pathlib import Path
import re
import sqlite3
from threading import Event, Lock, Thread
import time

import cv2

try:
    from .vision.tracker import Tracker
except ImportError:  # server.py was run as a plain file
    from vision.tracker import Tracker

ROADS = ("North", "East", "South", "West")
AMBER, ALL_RED = 3, 2
CALL = 30  # seconds to remember an emergency that is briefly out of view
STALE = 6  # seconds without a picture or reading before a road counts as offline
VIDEOS = Path(__file__).resolve().parent.parent / "videos"
TYPES = {".mp4", ".webm", ".avi", ".mov", ".mkv"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS live_sessions (
    id INTEGER PRIMARY KEY, started TEXT NOT NULL, ended TEXT, sources TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS live_readings (
    id INTEGER PRIMARY KEY, session INTEGER NOT NULL REFERENCES live_sessions(id), time TEXT NOT NULL,
    road TEXT NOT NULL, vehicles INTEGER NOT NULL, waiting INTEGER NOT NULL,
    longest_wait INTEGER NOT NULL, emergency TEXT, types TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS live_signals (
    id INTEGER PRIMARY KEY, session INTEGER NOT NULL REFERENCES live_sessions(id), time TEXT NOT NULL,
    command TEXT NOT NULL, reason TEXT NOT NULL,
    north TEXT NOT NULL, east TEXT NOT NULL, south TEXT NOT NULL, west TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS live_readings_time ON live_readings(time);
CREATE INDEX IF NOT EXISTS live_signals_time ON live_signals(time);
"""
COLUMNS = {
    "readings": "time, road, vehicles, waiting, longest_wait, emergency, types",
    "signals": "time, command, reason, north, east, south, west",
    "sessions": "id, started, ended, sources",
}


def plural(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


class Signal:
    """One green at a time, chosen from the queues measured now."""
    def __init__(self, roads, low=8, high=45, patience=60):
        self.roads, self.low, self.high, self.patience = list(roads), low, high, patience
        self.road, self.phase, self.since, self.length = self.roads[0], "red", None, low
        self.reason, self.red_for = "Starting with all roads red", {}
        self.calls = {}  # emergencies still owed a green: road -> (name, last seen)
        self.spent = set()  # emergencies that used their longest green

    def states(self):
        return ["red" if d != self.road or self.phase == "red" else self.phase for d in range(4)]

    def choose(self, t, queues, ems, roads):
        """The next road, and why. None when no other road needs a turn."""
        for d in roads:
            if ems.get(d):
                return d, f"{ems[d]} detected on {ROADS[d]}"
        waiting = [d for d in roads if queues.get(d)]
        if not waiting:
            return None
        age = {d: t - self.red_for.get(d, t) for d in waiting}
        d = max(waiting, key=lambda d: age[d])
        if age[d] >= self.patience:
            return d, f"{ROADS[d]} has waited {round(age[d])} seconds"
        # Each 10 seconds of waiting counts like one more vehicle.
        d = max(waiting, key=lambda d: queues[d] + age[d]/10)
        return d, f"{plural(queues[d], 'vehicle')} waiting on {ROADS[d]}"

    def step(self, t, queues, ems):
        """Advance to time t. Returns the command to send, or None if nothing changed."""
        if self.since is None:
            self.since = t
        self.spent = {d for d in self.spent if ems.get(d)}
        ems = {d: name for d, name in ems.items() if name and d not in self.spent}
        self.calls.update({d: (name, t) for d, name in ems.items()})
        if self.phase == "green":
            self.calls.pop(self.road, None)
        self.calls = {d: call for d, call in self.calls.items() if t - call[1] <= CALL}
        wanted = {d: name for d, (name, _) in self.calls.items()}
        for d in self.roads:
            if queues.get(d) and not (d == self.road and self.phase == "green"):
                self.red_for.setdefault(d, t)
            else:
                self.red_for.pop(d, None)
        age = t - self.since
        if self.phase == "green":
            others = [d for d in self.roads if d != self.road]
            nxt = self.choose(t, queues, wanted, others)
            urgent = nxt and wanted.get(nxt[0]) and not ems.get(self.road)
            if ems.get(self.road):
                if age < 2*self.high:
                    return None
                self.spent.add(self.road)
            if not nxt:
                return None
            # An emergency may cut a green short, but drivers still get a few seconds.
            if not (urgent and age >= min(5, self.low)):
                if age < self.length or (queues.get(self.road) and age < self.high):
                    return None
            return self.change("amber", t, nxt[1], f"Turn {ROADS[self.road]} amber")
        if self.phase == "amber":
            if age < AMBER:
                return None
            return self.change("red", t, "Clearing the junction", "Turn all roads red")
        if age < ALL_RED:
            return None
        self.road, reason = self.choose(t, queues, wanted, self.roads) or (self.road, "No vehicles waiting")
        # About 2 seconds per queued vehicle, plus 2 to start moving.
        self.length = max(self.low, min(self.high, 2 + 2*queues.get(self.road, 0)))
        return self.change("green", t, reason, f"Turn {ROADS[self.road]} green")

    def change(self, phase, t, reason, command):
        self.phase, self.since, self.reason = phase, t, reason
        return command


def parse_source(text, hosted=False):
    """Return (kind, value, label). The label never contains a camera password."""
    text = str(text).strip().strip('"')
    if text.lower() == "browser":
        return "browser", None, "Camera or video in the browser"
    if text.lower() == "sensor":
        return "sensor", None, "Sensor or other software"
    if re.fullmatch(r"\d", text):
        if hosted:
            raise ValueError("A hosted server has no webcam. Choose this device's camera instead.")
        return "webcam", int(text), f"Webcam {text}"
    if re.match(r"(rtsp|rtsps|http|https)://", text, re.I):
        host = re.sub(r"^(\w+://)(?:[^/]*@)?([^/?#]*).*$", r"\1\2", text)
        return "stream", text, f"IP camera {host}"
    path = Path(text)
    if hosted or not path.is_absolute():
        path = VIDEOS / path.name
    if path.suffix.lower() not in TYPES or not path.is_file():
        raise ValueError("Video not found. Put it in the videos folder, or paste its full path.")
    return "file", str(path), path.name


def list_videos():
    return sorted(p.name for p in VIDEOS.glob("*") if p.suffix.lower() in TYPES) if VIDEOS.is_dir() else []


class Camera(Thread):
    """Keep only the newest picture, so slow analysis never builds up a delay."""
    def __init__(self, kind, value):
        super().__init__(daemon=True)
        self.kind, self.value = kind, value
        self.lock, self.halt = Lock(), Event()
        self.picture, self.stamp, self.part = None, None, 0
        self.status = "Connecting"

    def open(self):
        if self.kind == "webcam":
            return cv2.VideoCapture(self.value, cv2.CAP_DSHOW)
        if self.kind == "stream":
            return cv2.VideoCapture(self.value, cv2.CAP_FFMPEG,
                                    [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 8000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 8000])
        return cv2.VideoCapture(self.value)

    def run(self):
        while not self.halt.is_set():
            cap = self.open()
            fps = cap.get(cv2.CAP_PROP_FPS)
            fps = fps if 1 <= fps <= 120 else 25
            start, count, kept = time.monotonic(), 0, 0
            while not self.halt.is_set() and cap.grab():
                now = time.monotonic()
                if now - kept >= .3:
                    ok, frame = cap.retrieve()
                    if ok:
                        with self.lock:
                            self.picture, self.stamp, self.status = frame, now, "Live"
                        kept = now
                count += 1
                if self.kind == "file":  # play a recording at its real speed
                    self.halt.wait(max(0, start + count/fps - time.monotonic()))
            cap.release()
            with self.lock:
                self.part += 1  # a restarted video or connection needs new tracks
                if not count:
                    self.status = "No picture. Check the camera, then retrying"
                elif self.kind != "file":
                    self.status = "Reconnecting"
            if self.kind != "file" or not count:
                self.halt.wait(3)

    def read(self):
        with self.lock:
            return self.picture, self.stamp, self.part, self.status


class Upload:
    """Pictures that the live page sends from a camera or video on the viewer's device."""
    def __init__(self):
        self.lock, self.halt = Lock(), Event()
        self.latest = None, None, 0, "Waiting for pictures"

    def start(self):
        pass

    def push(self, picture, part):
        with self.lock:
            self.latest = picture, time.monotonic(), part, "Live"

    def read(self):
        with self.lock:
            return self.latest


class Live:
    def __init__(self, db, lock, detector, hosted=False):
        """`lock` guards the shared models. `detector` returns them."""
        self.db, self.models, self.detector, self.hosted = db, lock, detector, hosted
        self.state, self.control = Lock(), Lock()
        self.halt, self.threads, self.session = Event(), [], None
        self.roads, self.signal, self.error = {}, None, None
        with closing(sqlite3.connect(db)) as con:
            con.executescript(SCHEMA)
            for table in ("live_readings", "live_signals"):
                con.execute(f"DELETE FROM {table} WHERE time < datetime('now','localtime','-30 days')")
            con.execute("UPDATE live_sessions SET ended = COALESCE((SELECT MAX(time) FROM live_readings "
                        "WHERE session = live_sessions.id), started) WHERE ended IS NULL")
            con.commit()

    def start(self, sources, threaded=True):
        found = {}
        for name, text in sources.items():
            if name not in ROADS:
                raise ValueError("Unknown road")
            if str(text).strip():
                found[ROADS.index(name)] = parse_source(text, self.hosted)
        if not found:
            raise ValueError("Choose a camera, video or sensor for at least one road.")
        with self.control:
            self.end()
            labels = {ROADS[d]: found[d][2] for d in sorted(found)}
            with closing(sqlite3.connect(self.db)) as con:
                session = con.execute("INSERT INTO live_sessions(started,sources) VALUES(?,?)",
                                      (self.now(), json.dumps(labels))).lastrowid
                con.commit()
            with self.state:
                self.session, self.error = session, None
                self.signal = Signal(sorted(found))
                self.roads = {d: dict(kind=kind, label=label, camera=None, tracker=Tracker(3), part=0, seen=None,
                                      stamp=None, status="Waiting for data" if kind == "sensor" else "Connecting",
                                      jpeg=None, reading=None) for d, (kind, _, label) in sorted(found.items())}
            self.halt = Event()
            if threaded:
                for d, (kind, value, _) in found.items():
                    if kind != "sensor":
                        self.roads[d]["camera"] = Upload() if kind == "browser" else Camera(kind, value)
                        self.roads[d]["camera"].start()
                # Separate threads, so slow picture analysis never delays the lights.
                self.threads = [Thread(target=self.repeat, args=(self.halt, *job), daemon=True)
                                for job in ((self.watch, 1), (self.cycle, .5))]
                for thread in self.threads:
                    thread.start()

    def stop(self):
        with self.control:
            self.end()

    def end(self):
        if self.session is None:
            return
        self.halt.set()
        for road in self.roads.values():
            if road["camera"]:
                road["camera"].halt.set()
        for thread in self.threads:
            thread.join(15)
        with closing(sqlite3.connect(self.db)) as con:
            con.execute("UPDATE live_sessions SET ended=? WHERE id=?", (self.now(), self.session))
            con.commit()
        with self.state:
            self.session, self.threads = None, []

    @staticmethod
    def now():
        return datetime.now().isoformat(sep=" ", timespec="seconds")

    def repeat(self, halt, job, every):
        while not halt.is_set():
            began = time.monotonic()
            try:
                job(began)
                if self.error and self.error[0] == job.__name__:
                    self.error = None
            except Exception as error:  # keep the junction running after one bad picture
                self.error = job.__name__, f"{type(error).__name__}: {error}"
            halt.wait(max(.05, every - (time.monotonic() - began)))

    def watch(self, _):
        for road in list(self.roads.values()):
            if road["camera"] and not self.halt.is_set():
                self.look(road)

    def cycle(self, t):
        with self.state:
            queues, ems, rows = {}, {}, []
            for d, road in self.roads.items():
                fresh = road["stamp"] is not None and t - road["stamp"] <= STALE
                r = road["reading"]
                if fresh:
                    queues[d] = r["waiting"]
                    ems[d] = r["emergency"]
                    if road["seen"] != road["stamp"]:
                        road["seen"] = road["stamp"]
                        rows.append((self.session, self.now(), ROADS[d], r["vehicles"], r["waiting"],
                                     r["longest"], r["emergency"], json.dumps(r["types"])))
                else:
                    # A road we cannot see still gets regular turns.
                    queues[d] = 1
                    if road["kind"] == "sensor" and road["stamp"] is not None:
                        road["status"] = "No new data"
            command = self.signal.step(t, queues, ems)
            states, reason, session = self.signal.states(), self.signal.reason, self.session
        with closing(sqlite3.connect(self.db)) as con:
            con.executemany("INSERT INTO live_readings(session,time,road,vehicles,waiting,longest_wait,emergency,types) "
                            "VALUES(?,?,?,?,?,?,?,?)", rows)
            if command:
                con.execute("INSERT INTO live_signals(session,time,command,reason,north,east,south,west) "
                            "VALUES(?,?,?,?,?,?,?,?)", (session, self.now(), command, reason, *states))
            con.commit()

    def look(self, road):
        frame, stamp, part, status = road["camera"].read()
        road["status"] = status
        if frame is None or stamp == road["stamp"]:
            return
        if part != road["part"]:
            road["tracker"], road["part"] = Tracker(3), part
        size = min(1, 960/max(frame.shape[:2]))
        if size < 1:
            frame = cv2.resize(frame, None, fx=size, fy=size, interpolation=cv2.INTER_AREA)
        with self.models:
            found = road["tracker"].process(frame, self.detector(), stamp)
        types, alert = {}, None
        view = frame.copy()
        for o in found["objects"]:
            types[o["label"]] = types.get(o["label"], 0) + 1
            alert = alert or (o["label"] if o["emergency"] else None)
            x, y, w, h = map(int, o["box"])
            color = (60, 60, 255) if o["emergency"] else (43, 182, 255) if o["waiting"] else (255, 195, 22)
            cv2.rectangle(view, (x, y), (x+w, y+h), color, 2)
            text = f"Waiting {int(o['seconds'])}s" if o["waiting"] and not o["emergency"] else o["label"]
            cv2.putText(view, text, (x, max(12, y-4)), cv2.FONT_HERSHEY_SIMPLEX, .45, color, 1, cv2.LINE_AA)
        reading = dict(vehicles=len(found["objects"]), waiting=found["waiting"], emergency=alert, types=types,
                       longest=int(max((o["seconds"] for o in found["objects"] if o["waiting"]), default=0)))
        jpeg = cv2.imencode(".jpg", view, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes()
        with self.state:
            road.update(reading=reading, jpeg=jpeg, stamp=stamp)

    def upload(self, name, picture, part):
        with self.state:
            road = self.roads.get(ROADS.index(name)) if self.session and name in ROADS else None
            if not road or road["kind"] != "browser" or not road["camera"]:
                raise LookupError("Live mode is not waiting for pictures on this road")
            road["camera"].push(picture, part)

    def receive(self, data):
        """Counts from another device or program, for a road set to 'sensor'."""
        if not isinstance(data, dict) or data.get("road") not in ROADS:
            raise ValueError("road must be North, East, South or West")
        numbers = [data.get("vehicles", data.get("waiting")), data.get("waiting"), data.get("longest_wait", 0)]
        if any(type(n) is not int or not 0 <= n <= 100000 for n in numbers) or max(numbers[:2]) > 500:
            raise ValueError("vehicles and waiting must be whole numbers from 0 to 500")
        if numbers[1] > numbers[0]:
            raise ValueError("waiting cannot be more than vehicles")
        emergency = data.get("emergency")
        if emergency not in (None, "Ambulance", "Fire engine", "Police"):
            raise ValueError("emergency must be Ambulance, Fire engine, Police or null")
        with self.state:
            road = self.roads.get(ROADS.index(data["road"])) if self.session else None
            if not road or road["kind"] != "sensor":
                raise LookupError("Start live mode with this road set to Sensor first")
            road.update(stamp=time.monotonic(), status="Live", reading=dict(
                vehicles=numbers[0], waiting=numbers[1], longest=numbers[2], emergency=emergency, types={}))

    def picture(self, d):
        with self.state:
            return self.roads[d]["jpeg"] if d in self.roads else None

    def snapshot(self):
        t = time.monotonic()
        with self.state:
            running = self.session is not None
            roads = [dict(road=ROADS[d], source=r["label"], status=r["status"], picture=bool(r["jpeg"]),
                          age=None if r["stamp"] is None else round(t-r["stamp"], 1), **(r["reading"] or {}))
                     for d, r in self.roads.items()] if running else []
            signal = None
            if running:
                s = self.signal
                signal = dict(states=dict(zip(ROADS, s.states())), phase=s.phase, road=ROADS[s.road], reason=s.reason,
                              seconds=0 if s.since is None else int(t-s.since))
            out = dict(running=running, hosted=self.hosted, session=self.session, simulationOnly=True, roads=roads, signal=signal,
                       error=self.error and self.error[1])
        with closing(sqlite3.connect(self.db)) as con:
            out["saved"] = dict(readings=con.execute("SELECT COUNT(*) FROM live_readings").fetchone()[0],
                                signals=con.execute("SELECT COUNT(*) FROM live_signals").fetchone()[0])
        return out

    def records(self, table, limit):
        with closing(sqlite3.connect(self.db)) as con:
            con.row_factory = sqlite3.Row
            rows = con.execute(f"SELECT {COLUMNS[table]} FROM live_{table} ORDER BY id DESC LIMIT ?", (limit,))
            return [dict(r) for r in rows]
