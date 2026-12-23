"""Local-only Flask companion for the AutoPilot simulator."""
import os
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "2097152")
os.environ["OPENBLAS_NUM_THREADS"] = "1"

from collections import OrderedDict
from contextlib import closing
import csv
import hmac
import io
import re
import sqlite3
from pathlib import Path
from threading import Lock, Timer
import sys
import webbrowser

import cv2
from flask import Flask, Response, abort, jsonify, request, send_from_directory
import numpy as np
from werkzeug.middleware.proxy_fix import ProxyFix

if __package__:
    from .vision.model import Detector, ROOT
    from .vision.tracker import Tracker
    from .vision.road import Road
    from .live import COLUMNS, ROADS, Live, list_videos
else:  # Allow Run Python File in VS Code as well as python -m backend.server.
    from vision.model import Detector, ROOT
    from vision.tracker import Tracker
    from vision.road import Road
    from live import COLUMNS, ROADS, Live, list_videos

HOME = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "FlowPilotLab"
FRONTEND = ROOT / "frontend"
STATIC = {
    "index.html", "camera.html", "tracking.html", "connected.html", "live.html",
    "css/styles.css", "css/camera.css", "css/tracking.css", "css/connected.css", "css/live.css",
    "js/camera.js", "js/report.js", "js/start.js", "js/tracking.js", "js/live.js",
    "js/app.js", "js/engine.js", "js/story.js", "js/junction.js", "js/street.js", "js/map.js", "js/corridor.js", "js/connected.js",
    "assets/logo.svg", "assets/three.min.js", "assets/icons.js",
    "assets/manrope-latin-wght-normal.woff2",
}


def read_jpeg():
    """The picture in this request, or an error response."""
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
    return image


def create_app(home=HOME, detector=None, road=None, hosted=None):
    """`hosted` is None on your own computer, or dict(hosts, password) on a public server."""
    app = Flask(__name__, static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=1600000, TRUSTED_HOSTS=["127.0.0.1", "localhost"])
    if hosted:
        app.config["TRUSTED_HOSTS"] = hosted["hosts"]
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=0, x_proto=1)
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
    road = road or Road()

    def models():
        """Load once. Call with the lock held."""
        nonlocal detector
        detector = detector or Detector()
        return detector

    live = app.extensions["live"] = Live(db, lock, models, bool(hosted))

    @app.before_request
    def protect():
        """On a public server, only people with the password can see or change live mode."""
        if not hosted or not (request.path == "/live.html" or request.path.startswith("/api/live")):
            return None
        password = hosted["password"] or ""
        if len(password) < 8:
            return Response("Live mode is off. Set LIVE_PASSWORD (8 characters or more) on the server.", 503)
        given = request.authorization.password if request.authorization else None
        if not given or not hmac.compare_digest(given.encode(), password.encode()):
            return Response("Enter the live mode password.", 401, {"WWW-Authenticate": 'Basic realm="AutoPilot live"'})
        return None

    @app.before_request
    def local():
        if request.method == "POST":
            if request.headers.get("Origin") != request.host_url.rstrip("/") or request.headers.get("X-FlowPilot") != "1":
                abort(403)

    @app.after_request
    def secure(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; "
            "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
        )
        return response

    @app.get("/")
    @app.get("/<path:name>")
    def static_page(name="camera.html" if hosted else "index.html"):
        if name not in STATIC:
            abort(404)
        return send_from_directory(FRONTEND, name)

    @app.get("/api/status")
    def status():
        with lock:
            try:
                models()
            except (cv2.error, OSError, ValueError, KeyError, StopIteration):
                app.logger.exception("Cannot load models")
                return jsonify(error="Local models unavailable. Open the simulator."), 503
        return jsonify(ready=True, hosted=bool(hosted))

    @app.get("/assets/cctv/reference.mp4")
    def road_video():
        return send_from_directory(road.video.parent, road.video.name)

    @app.get("/api/road")
    def recording():
        with lock:
            try:
                return jsonify(road.metadata())
            except OSError as error:
                app.logger.warning("No road recording: %s", error)
                return jsonify(error="No road recording"), 404

    @app.get("/api/road/<int:sample>")
    def detection(sample):
        with lock:
            if detector is None:
                abort(503)
            try:
                return jsonify(road.read(sample, detector))
            except ValueError:
                abort(400)
            except (cv2.error, OSError):
                app.logger.exception("Unavailable road frame")
                return jsonify(error="Cannot read the road recording."), 503

    @app.get("/api/history")
    def history():
        with closing(sqlite3.connect(db)) as con:
            con.row_factory = sqlite3.Row
            rows = con.execute("""SELECT MAX(t)+1 AS seconds, MAX(waiting) AS peak,
                SUM(alerts) AS alerts, MAX(sample) AS sample, MAX(recorded) AS recorded
                FROM samples GROUP BY run ORDER BY MAX(rowid) DESC LIMIT 5""").fetchall()
            return jsonify([dict(r) for r in rows])

    @app.get("/api/live")
    def live_state():
        return jsonify(live.snapshot())

    @app.get("/api/live/videos")
    def live_videos():
        return jsonify(list_videos())

    @app.post("/api/live/start")
    def live_start():
        sources = request.get_json()
        if not isinstance(sources, dict):
            abort(400)
        try:
            with lock:
                models()
            live.start(sources)
        except ValueError as error:
            return jsonify(error=str(error)), 400
        return jsonify(live.snapshot())

    @app.post("/api/live/stop")
    def live_stop():
        live.stop()
        return jsonify(live.snapshot())

    @app.post("/api/live/reading")
    def live_reading():
        try:
            live.receive(request.get_json())
        except ValueError as error:
            return jsonify(error=str(error)), 400
        except LookupError as error:
            return jsonify(error=str(error)), 409
        return jsonify(saved=True)

    @app.post("/api/live/frame")
    def live_frame():
        try:
            live.upload(request.args.get("road"), read_jpeg(), request.args.get("part", 0, type=int))
        except LookupError as error:
            return jsonify(error=str(error)), 409
        return jsonify(received=True)

    @app.get("/api/live/picture/<name>")
    def live_picture(name):
        data = live.picture(ROADS.index(name)) if name in ROADS else None
        return Response(data, mimetype="image/jpeg") if data else abort(404)

    @app.get("/api/live/<table>")
    def live_records(table):
        if table not in COLUMNS:
            abort(404)
        return jsonify(live.records(table, max(1, min(500, request.args.get("limit", 20, type=int)))))

    @app.get("/api/live/<table>.csv")
    def live_export(table):
        if table not in COLUMNS:
            abort(404)
        out = io.StringIO()
        write = csv.writer(out)
        write.writerow(COLUMNS[table].split(", "))
        # Oldest first. A leading quote stops a spreadsheet from running text as a formula.
        for row in reversed(live.records(table, 1000000)):
            write.writerow(["'" + v if isinstance(v, str) and v[:1] in "=+-@" else v for v in row.values()])
        return Response(out.getvalue(), mimetype="text/csv",
                        headers={"Content-Disposition": f"attachment; filename=autopilot-{table}.csv"})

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
        image = read_jpeg()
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
        page = "live.html" if "--live" in sys.argv else "camera.html" if "--clips" in sys.argv else "tracking.html"
        Timer(1.5, lambda: webbrowser.open("http://127.0.0.1:5077/" + page)).start()
    app.run(host="127.0.0.1", port=5077, debug=False, use_reloader=False)

