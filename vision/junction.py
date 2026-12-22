"""Analyse synchronized four-camera traffic recordings on a shared clock."""
import json
from pathlib import Path

import cv2
import numpy as np

from vision.model import ROOT, VEHICLES

MEDIA = ROOT / "assets" / "cctv"
RUNS = (254, 942)
CAMERAS = (8, 5, 6, 7)
# Ground-contact regions in the 640 x 360 aligned camera frames, N/E/S/W.
# Restrict waiting counts to each inbound lane and its stop line. The four
# views of the shared conflict area must not be summed as extra arrivals.
ZONES = (
    ((0, 108), (34, 118), (68, 148), (0, 178)),
    ((298, 0), (363, 0), (458, 114), (354, 119)),
    ((28, 69), (98, 69), (157, 148), (21, 160)),
    ((450, 0), (508, 0), (490, 120), (389, 111)),
)
# The central roadway areas are used only to show crossing activity.
# Keep parking, equipment and delivery vehicles in the background out.
ROAD = (
    ((0, 166), (170, 118), (453, 118), (640, 161), (640, 360), (0, 360)),
    ((0, 157), (215, 146), (350, 109), (540, 107), (640, 140), (640, 360), (264, 360), (154, 245), (0, 222)),
    ((13, 148), (292, 134), (505, 142), (640, 188), (480, 360), (0, 360)),
    ((30, 239), (136, 144), (380, 113), (555, 120), (640, 213), (640, 360), (231, 360)),
)


def contains(poly, point):
    return cv2.pointPolygonTest(np.asarray(poly, np.int32), point, False) >= 0


def camera_files(run):
    return tuple(f"isc-{run}-{c}.webm" for c in CAMERAS)


def metadata(run):
    if run not in RUNS:
        raise ValueError("Unknown recording")
    item = json.loads((MEDIA/f"isc-{run}.json").read_text(encoding="utf-8"))
    if tuple(cam["file"] for cam in item["cameras"]) != camera_files(run):
        raise ValueError("Camera files do not match the recording")
    if tuple(cam["id"] for cam in item["cameras"]) != CAMERAS:
        raise ValueError("Camera order mismatch")
    return {**item, "zones": ZONES}


def detect(frames, detector):
    # Pack four separate images into one network pass to keep up on the CPU.
    # Padding prevents boxes on the two rows from bleeding into one another.
    grid = np.full((640,640,3),114,np.uint8)
    for d, frame in enumerate(frames):
        x, y = (d%2)*320, (d//2)*320+70
        grid[y:y+180,x:x+320] = cv2.resize(frame,(320,180),interpolation=cv2.INTER_AREA)
    result = [[] for _ in CAMERAS]
    for (x,y,w,h),score,kind in detector.boxes(grid, people=True):
        if score < (.32 if kind == 0 else .34):
            continue
        col, row = int((x+w/2)//320), int((y+h/2)//320)
        lane = row*2 + col
        x, y = x-col*320, y-row*320-70
        x1,y1,x2,y2 = max(0,x)*2, max(0,y)*2, min(320,x+w)*2, min(180,y+h)*2
        if x2-x1 < 12 or y2-y1 < 12:
            continue
        point = ((x1+x2)/2., y2-0.10*(y2-y1))
        approach = contains(ZONES[lane],point)
        if kind != 0 and not approach and not contains(ROAD[lane],point):
            continue
        result[lane].append(dict(box=[x1,y1,x2-x1,y2-y1],
                                 label=VEHICLES.get(kind,"Person"),
                                 area="person" if kind==0 else "inbound" if approach else "junction",
                                 score=round(float(score),3)))
    return result


class Junction:
    """Cache detections per aligned source frame, shared across replays."""
    def __init__(self):
        self.cache = {}
        self.run = self.pos = None
        self.caps = []

    def close(self):
        for cap in self.caps:
            cap.release()
        self.caps = []
        self.run = self.pos = None

    def read(self, run, sample, detector):
        key = (run, sample)
        if key in self.cache:
            return self.cache[key]
        data = metadata(run)
        if not 0 <= sample < data["duration"]*2:
            raise ValueError("Outside the shared recording interval")
        idx = (sample*data["fps"]+1)//2
        if self.run != run:
            self.close()
            self.caps = [cv2.VideoCapture(str(MEDIA/cam["file"])) for cam in data["cameras"]]
            self.run, self.pos = run, 0
        frames = []
        for cap in self.caps:
            if idx < self.pos or idx-self.pos > 15:
                cap.set(cv2.CAP_PROP_POS_FRAMES,idx)
            else:
                for _ in range(self.pos,idx):
                    cap.grab()
            ok, frame = cap.read()
            if not ok or int(cap.get(cv2.CAP_PROP_POS_FRAMES)) != idx+1:
                self.close()
                raise OSError("A synchronized camera frame is unavailable")
            frames.append(frame)
        self.pos = idx+1
        result = {"frame":idx, "ms":round(1000*idx/data["fps"]), "views":detect(frames,detector)}
        self.cache[key] = result
        if sample == 2*data["duration"]-1:
            self.close()
        return result

