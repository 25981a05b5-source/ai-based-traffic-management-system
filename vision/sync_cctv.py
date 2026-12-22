"""Align four FHWA ISC visual cameras using the collection's per-frame clocks."""
import argparse
from bisect import bisect_left
import csv
from datetime import datetime, timedelta
import json
import math
from pathlib import Path

import cv2

CAMERAS = (8, 5, 6, 7)  # North, east, south, west. ISC site diagram, figure 2.
FPS = 15


def times(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if any(int(row["Image_number"]) != n for n, row in enumerate(rows)):
        raise ValueError(f"Missing frame number in {path}")
    stamps = [datetime.strptime(row["Timestamp"], "%Y-%m-%d-%H-%M-%S_%f") for row in rows]
    if not stamps or any(a >= b for a, b in zip(stamps, stamps[1:])):
        raise ValueError(f"Invalid timestamps in {path}")
    return stamps


def align(clocks, start, count, fps=FPS):
    if len(clocks) != 4 or count <= 0:
        raise ValueError("Expected four cameras and a positive duration")
    if any(start < row[0] or start + timedelta(seconds=(count-1)/fps) > row[-1] for row in clocks):
        raise ValueError("The selection must be inside the shared recording interval")
    indices = [[] for _ in clocks]
    max_error = max_spread = 0
    for k in range(count):
        stamp = start + timedelta(seconds=k/fps)
        actual = []
        for row, chosen in zip(clocks, indices):
            i = bisect_left(row, stamp)
            if i and stamp-row[i-1] < row[i]-stamp:
                i -= 1
            chosen.append(i)
            actual.append(row[i])
            max_error = max(max_error, abs((row[i]-stamp).total_seconds()))
        max_spread = max(max_spread, (max(actual)-min(actual)).total_seconds())
    return indices, round(max_error*1000, 2), round(max_spread*1000, 2)


def export(src, dst, chosen, expected):
    cap = cv2.VideoCapture(str(src))
    if not cap.isOpened() or int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) != expected:
        raise ValueError(f"Frame and timing counts differ for {src}")
    out = cv2.VideoWriter(str(dst), cv2.VideoWriter_fourcc(*"VP80"), FPS, (640,360))
    if not out.isOpened():
        raise RuntimeError("OpenCV needs VP8 video encoding support")
    pos = -1
    try:
        for index in chosen:
            while pos < index:
                if not cap.grab():
                    raise ValueError("Source ended before the final timestamp")
                pos += 1
            ok, image = cap.retrieve()
            if not ok:
                raise ValueError(f"Cannot decode source frame {index}")
            out.write(cv2.resize(image,(640,360),interpolation=cv2.INTER_AREA))
    finally:
        out.release()
        cap.release()


def prepare(folder, run, dest, start_at=None, seconds=None):
    stems = [f"VisualCamera{camera}_Run_{run}" for camera in CAMERAS]
    clocks = [times(folder/(s+"_frame-timing.csv")) for s in stems]
    earliest = max(row[0] for row in clocks)
    start = datetime.fromisoformat(start_at) if start_at else earliest.replace(microsecond=0)+timedelta(seconds=1)
    duration = seconds or math.floor((min(r[-1] for r in clocks)-start).total_seconds())
    frames = FPS*duration
    assignments, error, spread = align(clocks, start, frames)
    if error > 100:
        raise ValueError("A camera is missing data near the requested capture time")
    dest.mkdir(exist_ok=True,parents=True)
    meta = dict(run=run, start=start.isoformat(), duration=duration, fps=FPS,
                maxErrorMs=error, maxSpreadMs=spread, cameras=[])
    for c, s, row, chosen in zip(CAMERAS, stems, clocks, assignments):
        filename = f"isc-{run}-{c}.webm"
        export(folder/(s+".mp4"), dest/filename, chosen, len(row))
        meta["cameras"].append(dict(id=c,file=filename,source=s+".mp4",
                                    sourceFrames=len(row),first=chosen[0],last=chosen[-1]))
    (dest/f"isc-{run}.json").write_text(json.dumps(meta, indent=2)+"\n", encoding="utf-8")
    print(json.dumps(meta),flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("run", type=int)
    parser.add_argument("--out", type=Path, default=Path("assets/cctv"))
    parser.add_argument("--start", help="ISO time from the supplied frame timing files")
    parser.add_argument("--seconds", type=int)
    args = parser.parse_args()
    prepare(args.folder, args.run, args.out, args.start, args.seconds)

