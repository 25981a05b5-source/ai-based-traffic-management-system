"""Check both stages on held-out image inputs. No footage or latency claim."""
import argparse
from pathlib import Path
import json
import cv2
import numpy as np

from vision.model import Detector, MODELS, NAMES
from vision.train import examples
from vision.tracker import Tracker


def evaluate(data, previews=False):
    detector = Detector()
    by_source = {}
    for split, key, label, image in examples(data):
        if split != "test":
            break
        source = key.split("/")[0]
        stats = by_source.setdefault(source, {k: [0]*4 for k in
                                      ("tested", "vehicle_found", "correct", "wrong_service_alert")})
        stats["tested"][label] += 1
        # Repeated frames test the event path, not temporal reliability.
        tracker = Tracker()
        tracker.process(image, detector, 0)
        first = tracker.process(image, detector, 1)
        result = tracker.process(image, detector, 2)
        services = {e["kind"]-5 for e in first["events"]+result["events"] if e["type"] == "ems"}
        stats["vehicle_found"][label] += int(bool(result["objects"]))
        stats["wrong_service_alert"][label] += int(bool(services - {label}))
        correct = services == ({label} if label else set())
        stats["correct"][label] += int(correct)
        if previews and correct and result["objects"]:
            out = data/"previews"/str(label)
            out.mkdir(parents=True, exist_ok=True)
            score = max(o["score"] for o in result["objects"])
            name = f"{source}-{round(score*1000)}-{stats['tested'][label]}.jpg"
            cv2.imwrite(str(out/name), image, [cv2.IMWRITE_JPEG_QUALITY, 96])
    report = dict(classes=NAMES, by_source=by_source)
    print(json.dumps(report))
    (MODELS/"pipeline.json").write_text(json.dumps(report, indent=2)+"\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--previews", action="store_true", help="Save local example candidates outside the project")
    args = parser.parse_args()
    evaluate(args.data, args.previews)

