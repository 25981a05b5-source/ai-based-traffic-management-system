"""Cut ordinary vehicles out of traffic recordings, as examples of what is NOT an emergency.

Check every recording first. It must not contain a real emergency vehicle.
"""
import argparse
from pathlib import Path

import cv2

from .model import Detector, crop
from .tracker import Tracker


def extract(video, out, detector):
    out.mkdir(parents=True, exist_ok=True)
    cap = cv2.VideoCapture(str(video))
    step = max(1, round(cap.get(cv2.CAP_PROP_FPS) or 20))
    tracker, index, saved = Tracker(), 0, 0
    while cap.grab():
        if index % step == 0:
            ok, frame = cap.retrieve()
            if not ok:
                break
            size = min(1, 960 / max(frame.shape[:2]))  # the size the live page sends
            if size < 1:
                frame = cv2.resize(frame, None, fx=size, fy=size)
            t = index // step
            for item in tracker.process(frame, detector, t)["objects"]:
                if min(item["box"][2:]) >= 36:
                    name = f"{video.stem}__{item['id']:04d}__{t:03d}.jpg"
                    cv2.imwrite(str(out/name), crop(frame, item["box"]), [cv2.IMWRITE_JPEG_QUALITY, 95])
                    saved += 1
        index += 1
    cap.release()
    return saved


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("videos", type=Path, nargs="+")
    parser.add_argument("--data", type=Path, required=True)
    args = parser.parse_args()
    model = Detector()
    for path in args.videos:
        print(path.name, extract(path, args.data/"traffic-crops", model), flush=True)
