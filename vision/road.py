"""Find vehicles per lane in one fixed-camera road recording."""
import json

import cv2
import numpy as np

from vision.model import ROOT, VEHICLES

MEDIA = ROOT / "assets" / "cctv"
VIDEO = MEDIA / "reference.mp4"
SETUP = MEDIA / "reference.json"
RATE = 2  # samples per second


def lane_at(dividers, point):
    """Lanes count from 1, left to right in the picture."""
    x, y = point
    lane = 1
    for line in dividers:
        xs, ys = zip(*line)
        if x > np.interp(y, ys, xs):
            lane += 1
    return lane


def locate(detections, setup):
    """Keep detections whose ground contact is on the road, and give each a lane."""
    road = np.asarray(setup["road"], np.int32)
    found = []
    for (x, y, w, h), score, kind in detections:
        point = (x+w/2., y+.9*h)
        if score < .25 or cv2.pointPolygonTest(road, point, False) < 0:
            continue
        found.append(dict(box=[x, y, w, h], label=VEHICLES[kind], area="inbound",
                          lane=lane_at(setup["dividers"], point), score=round(float(score), 3)))
    return found


class Road:
    """Cache results per sample, so a replay needs no new analysis."""
    def __init__(self, video=VIDEO, setup=SETUP):
        self.video, self.setup = video, setup
        self.cache, self.stamp, self.info = {}, None, None

    def metadata(self):
        """Raises OSError when there is no usable recording."""
        stamp = (self.video.stat().st_mtime_ns, self.setup.stat().st_mtime_ns)
        if stamp != self.stamp:
            setup = json.loads(self.setup.read_text(encoding="utf-8"))
            cap = cv2.VideoCapture(str(self.video))
            fps, frames = cap.get(cv2.CAP_PROP_FPS), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            size = [int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))]
            cap.release()
            if fps <= 0 or frames < 1:
                raise OSError("Unreadable recording")
            if size != [setup["width"], setup["height"]]:
                raise OSError("Lane setup was drawn for a different picture size")
            self.info = {**setup, "fps": fps, "frames": frames, "duration": frames/fps,
                         "rate": RATE, "samples": int((frames-1)/fps*RATE)+1}
            self.cache, self.stamp = {}, stamp
        return self.info

    def read(self, sample, detector):
        info = self.metadata()
        if not 0 <= sample < info["samples"]:
            raise ValueError("Outside the recording")
        if sample not in self.cache:
            index = min(round(sample/RATE*info["fps"]), info["frames"]-1)
            cap = cv2.VideoCapture(str(self.video))
            cap.set(cv2.CAP_PROP_POS_FRAMES, index)
            ok, frame = cap.read()
            cap.release()
            if not ok:
                raise OSError("Unavailable frame")
            self.cache[sample] = dict(ms=round(1000*index/info["fps"]),
                                      objects=locate(detector.boxes(frame), info))
        return self.cache[sample]
