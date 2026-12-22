"""Local-only Flask companion for the FlowPilot simulator."""
import os
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "2097152")
os.environ["OPENBLAS_NUM_THREADS"] = "1"

from collections import OrderedDict
from contextlib import closing
import re
import sqlite3
from pathlib import Path
from threading import Lock, Timer
import sys
import webbrowser

import cv2
from flask import Flask, abort, jsonify, request, send_from_directory
import numpy as np

from vision.model import Detector, ROOT
from vision.tracker import Tracker
from vision.junction import Junction, MEDIA, RUNS, camera_files, metadata

HOME = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "FlowPilotLab"
STATIC = {"index.html", "camera.html", "camera.js", "camera.css",
          "tracking.html", "tracking.js", "tracking.css", "app.js", "engine.js",
          "junction.js", "street.js", "map.js", "styles.css"}
ASSETS = { "logo.svg", "three.min.js", "icons.js", "manrope-latin-wght-normal.woff2"}


def create_app(home=HOME, detector=None):
    app = Flask(__name__, static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=1600000, TRUSTED_HOSTS=["127.0.0.1", "localhost"])
    home.mkdir(parents=True, exist_ok=True)
    db = home/"history.sqlite3"
    with closing(sqlite3.connect(db)) as con:
        con.execute("""CREATE TABLE IF NOT EXISTS samples (
            run TEXT, lane INTEGER, t INTEGER, waiting INTEGER, alerts INTEGER,
            sample INTEGER, recorded DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY(run,lane,t))""")
        con.execute("DELETE FROM samples WHERE recorded < datetime('now','-30 days')")
        con.commit()
    lock = Lock()
    streams = OrderedDict()
    junction = Junction()

    @app.before_request
    def local():
        if request.method == "POST":
            if request.headers.get("Origin") != request.host_url.rstrip("/") or request.headers.get("X-FlowPilot") != "1":
                abort(403)

    @app.after_request
    def secure(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; "
            "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
        )
        return response

    @app.get("/")
    def index():
        return send_from_directory(ROOT, "index.html")

    @app.get("/<name>")
    def static_page(name):
        if name not in STATIC:
            abort(404)
        return send_from_directory(ROOT, name)

    @app.get("/assets/<name>")
    def static_asset(name):
        if name not in ASSETS:
            abort(404)
        return send_from_directory(ROOT/"assets", name)

    @app.get("/api/status")
    def status():
        nonlocal detector
        with lock:
            if detector is None:
                try:
                    detector = Detector()
                except (cv2.error, OSError, ValueError, KeyError, StopIteration):
                    app.logger.exception("Cannot load models")
                    return jsonify(error="Local models unavailable. Open the simulator."), 503
        return jsonify(ready=True, recordings=list(RUNS))

    @app.get("/assets/cctv/<name>")
    def cctv_video(name):
        if name not in {file for run in RUNS for file in camera_files(run)}:
            abort(404)
        return send_from_directory(MEDIA, name)

    @app.get("/api/cctv/<int:run>")
    def recording(run):
        if run not in RUNS:
            abort(404)
        return jsonify(metadata(run))

    @app.get("/api/cctv/<int:run>/<int:sample>")
    def detection(run, sample):
        if run not in RUNS:
            abort(404)
        with lock:
            if detector is None:
                abort(503)
            try:
                return jsonify(junction.read(run, sample, detector))
            except ValueError:
                abort(400)
            except (cv2.error, OSError):
                app.logger.exception("Unavailable CCTV frame")
                return jsonify(error="One or more camera feeds are unavailable."), 503

    @app.get("/api/history")
    def history():
        with closing(sqlite3.connect(db)) as con:
            con.row_factory = sqlite3.Row
            rows = con.execute("""SELECT MAX(t)+1 AS seconds, MAX(waiting) AS peak,
                SUM(alerts) AS alerts, MAX(sample) AS sample, MAX(recorded) AS recorded
                FROM samples GROUP BY run ORDER BY MAX(rowid) DESC LIMIT 5""").fetchall()
            return jsonify([dict(r) for r in rows])

    @app.post("/api/track", defaults={"monitor": True})
    @app.post("/api/frame", defaults={"monitor": False})
    def frame(monitor):
        # Monitor mode takes media timestamps, never inserts simulated arrivals
        # or writes images / detections into the junction's run history.
        run = request.args.get("run", "")
        lane = 0 if monitor else request.args.get("lane", type=int)
        t = request.args.get("t", type=int)
        sample_run = int(request.args.get("sample") == "1")
        stamp = request.args.get("ms", type=int) if monitor else None
        if monitor and stamp not in range(86400000):
            abort(400)
        if not re.fullmatch("[a-f0-9]{32}", run) or lane not in range(4) or t not in range(172800 if monitor else 86400):
            abort(400)
        if request.mimetype != "image/jpeg":
            abort(415)
        data = request.get_data()
        if not data.startswith(b"\xff\xd8\xff"):
            abort(400)
        try:
            image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        except cv2.error:
            abort(400)
        if image is None or min(image.shape[:2]) < 48 or max(image.shape[:2]) > 1600:
            abort(400)
        with lock:
            if detector is None:
                abort(503)
            key = run, lane, monitor
            tracker, last, result = streams.get(key, (Tracker(), -1, None))
            if t == last:
                if monitor and stamp != result["ms"]:
                    abort(409)
                return jsonify(result)
            if monitor and last >= 0 and stamp <= result["ms"]:
                abort(409)
            if t != last+1:
                return jsonify(error="Camera timing changed. Reset the run."), 409
            result = tracker.process(image, detector, stamp/1000 if monitor else t)
            if monitor:
                result["ms"] = stamp
                result.pop("events")
            else:
                with closing(sqlite3.connect(db)) as con:
                    con.execute("""INSERT OR REPLACE INTO samples(run,lane,t,waiting,alerts,sample)
                                VALUES(?,?,?,?,?,?)""", (run, lane, t, result["waiting"],
                                sum(e["type"] == "ems" for e in result["events"]), sample_run))
                    con.commit()
            streams[key] = tracker, t, result
            streams.move_to_end(key)
            if len(streams) > 32:
                streams.popitem(last=False)
            return jsonify(result)

    return app


if __name__ == "__main__":
    app = create_app()
    if "--open" in sys.argv:
        page = "camera.html" if "--clips" in sys.argv else "tracking.html"
        Timer(1.5, lambda: webbrowser.open("http://127.0.0.1:5077/" + page)).start()
    app.run(host="127.0.0.1", port=5077, debug=False, use_reloader=False)

