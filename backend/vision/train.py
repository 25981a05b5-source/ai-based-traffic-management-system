"""Train and evaluate the vehicle and roof heads on frozen MobileNetV2 features."""
import os
os.environ["OPENBLAS_NUM_THREADS"] = "2"

import argparse
import csv
import io
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

import cv2
import numpy as np
from .tiles import reconstruct
from .model import Detector, MODELS, NAMES, combine, crop, describe, probabilities

SPLITS = ("test", "valid", "train")
FLOOR = (0, .9, .7, .7)  # least score for each service, so an unclear siren does not alert
LIMIT = .003  # share of ordinary samples allowed to alert; low, to avoid wrong vehicles

def decode(data):
    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Undecodable training image")
    return image


def cars(archive, split):
    seen = set()
    with ZipFile(archive) as z:
        for path in sorted(z.namelist()):
            if f"/{split}/images/" not in path or not path.lower().endswith((".jpg", ".png", ".jpeg")):
                continue
            key = Path(path).name.split(".rf.")[0].lower()
            if key in seen:
                continue
            txt = path.rsplit(".", 1)[0].replace("/images/", "/labels/") + ".txt"
            rows = [list(map(float, line.split())) for line in z.read(txt).splitlines() if line.strip()]
            if not rows:
                continue
            c, x, y, w, h = max(rows, key=lambda row: row[3] * row[4])
            image = decode(z.read(path))
            height, width = image.shape[:2]
            if min(w * width, h * height) < 36:
                continue
            box = [round((x-w/2)*width), round((y-h/2)*height), round(w*width), round(h*height)]
            seen.add(key)
            yield "cars/" + key, int(c == 0), crop(image, box)


def fingerprints(image):
    tiny = cv2.resize(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), (9, 8), interpolation=cv2.INTER_AREA)
    for a in (tiny, tiny[::-1], tiny[:, ::-1], tiny[::-1, ::-1]):
        yield int.from_bytes(np.packbits(a[:, 1:] > a[:, :-1]).tobytes(), "big")


def indian(archive, split):
    rows = csv.reader(io.StringIO(archive.read(f"{split}/_classes.csv").decode("utf-8")), skipinitialspace=True)
    names = next(rows)[1:]
    emergency = {"ambulance": 1, "firetruck": 2, "police vehicle": 3}
    for name, *flags in sorted(rows):
        labels = [label for label, flag in zip(names, flags) if int(flag)]
        if not labels or (len(labels) > 1 and any(label in emergency for label in labels)):
            continue
        # Mixed traffic with only regular vehicles is a useful negative.
        image = decode(archive.read(split+"/"+name))
        label = emergency.get(labels[0], 0)
        yield "indian/" + name, label, image


def examples(root):
    # The export reuses short numeric filenames for unrelated vehicles. Group
    # by visual content, including mirrored variants, before fitting the model.
    hashes = []
    families = {}
    with ZipFile(root/"indian-full.zip") as archive:
        for split in SPLITS:
            for dataset in (reconstruct(indian(archive, split), split == "train", fingerprints), cars(root/"cars-labelled.zip", split)):
                for key, label, image in dataset:
                    # Preserve source splits. Avoid using other variations of the
                    # same named family in training if any were held for testing.
                    family = key.split(".rf.")[0], label
                    if families.setdefault(family, split) != split:
                        continue
                    prints = list(fingerprints(image))
                    if any((prints[0] ^ h).bit_count() <= 6 for h in hashes):
                        continue
                    hashes.extend(prints)
                    yield split, key, label, image


def fit(x, y, valid_x, valid_y):
    """Class-weighted cross entropy, Adam, select epoch by validation loss."""
    counts = np.bincount(y, minlength=4)
    if min(counts) == 0:
        raise ValueError("Training requires all four classes")
    scale = (len(y) / (4 * counts[y])) ** .85
    scale = (scale / scale.sum()).astype(np.float32)[:, None]
    target = np.eye(4, dtype=np.float32)[y]
    theta = np.zeros((x.shape[1]+1, 4), np.float32)
    x = np.column_stack((x, np.ones(len(x), np.float32)))
    m, v, best_loss = 0, 0, np.inf
    for t in range(1, 401):
        delta = (probabilities(x, theta, 0) - target) * scale
        grad = x.T @ delta
        grad[:-1] += .00004 * theta[:-1]
        m = .9*m + .1*grad
        v = .999*v + .001*grad**2
        theta -= .07 * (m/(1-.9**t)) / (np.sqrt(v/(1-.999**t)) + 1e-8)
        if t % 10 == 0:
            p = probabilities(valid_x, theta[:-1], theta[-1])
            loss = -np.log(p[np.arange(len(p)), valid_y] + 1e-9).mean()
            if loss < best_loss:
                best_loss, best, epoch = loss, theta.copy(), t
    return best[:-1], best[-1], epoch


def report(y, scores, threshold):
    pred = np.where(scores.max(axis=1) >= np.broadcast_to(threshold, (4,))[scores.argmax(axis=1)], scores.argmax(axis=1), 0)
    confusion = np.zeros((4, 4), dtype=int)
    np.add.at(confusion, (y, pred), 1)
    recall = confusion.diagonal() / np.maximum(1, confusion.sum(axis=1))
    precision = confusion.diagonal() / np.maximum(1, confusion.sum(axis=0))
    return dict(accuracy=round(float((pred == y).mean()), 4), confusion=confusion.tolist(),
                recall=recall.round(4).tolist(), precision=precision.round(4).tolist())


def main_vehicle(image, detector):
    found = [b for b in detector.boxes(image) if min(b[0][2:]) >= 36 and b[1] >= .35 and b[2] != 1]
    return max(found, key=lambda b: b[0][2]*b[0][3]*b[1]) if found else None


def vehicle_view(image, split, detector):
    """Cut out the vehicle as the live tracker does. Set training images upright,
    because the archive flips some of them and the roof must be at the top."""
    views = [image, image[::-1].copy()] if split == "train" else [image]
    found = [main_vehicle(view, detector) for view in views]
    best = max(range(len(views)), key=lambda k: found[k][1] if found[k] else 0)
    return crop(views[best], found[best][0]) if found[best] else image


def traffic_split(name):
    """Keep camera positions apart, so a parked vehicle cannot be in two splits."""
    video, _, second = name.split("__")
    if video == "delhi":
        return "train"
    if video == "hyd":
        t = int(second)
        return "train" if t < 27 else "test" if t > 30 else None
    scout = video.startswith("scout")
    camera = int(video[-1] if scout else video[11])
    late = "15-03" in video or (scout and "-1055-" not in video)
    if camera < 3:
        return "same_place_later" if late else "train"
    if camera == 3 and not late:
        return "valid"
    return "test" if camera == 4 or late else None


def false_alerts(rows):
    """Vehicles that would alert: two samples in a row must agree, as in the tracker."""
    tracks = {}
    for name, label in rows:
        video, number, second = name.split("__")
        tracks.setdefault((video, number), {})[int(second)] = label
    alerts = sum(any(c and seen.get(t-1) == c for t, c in seen.items()) for seen in tracks.values())
    return dict(vehicles=len(tracks), false_alerts=alerts)


def train(root, out):
    detector = Detector()
    cache = root/"features-roof"
    cache.mkdir(exist_ok=True)

    def features(image, tag, prepare=lambda im: im):
        file = cache / (hashlib.sha256(image.tobytes()+tag.encode()).hexdigest()+".npy")
        if not file.exists():
            view = prepare(image)
            np.save(file, np.array([describe(detector.encoder, v) for v in (view, view[:, ::-1].copy())]))
        return np.load(file, allow_pickle=False)

    data = {k: ([], []) for k in SPLITS}
    counts = {k: [0]*4 for k in SPLITS}
    indian_counts = {k: [0]*4 for k in SPLITS}
    def add(split, label, values):
        data[split][0].extend(values)
        data[split][1].extend([label]*len(values))

    for i, (split, key, label, image) in enumerate(examples(root)):
        counts[split][label] += 1
        prepare = lambda im: im
        if key.startswith("indian/"):
            indian_counts[split][label] += 1
            prepare = lambda im, s=split: vehicle_view(im, s, detector)
        values = features(image, split, prepare)
        # Mirror images add variety to training, not extra test cases.
        add(split, label, values if split != "test" else values[:1])
        if i % 250 == 0:
            print(i, counts, flush=True)

    # Ambulance photos supplied for this project, already cut to one vehicle each.
    photos = sorted((root/"ambulance-photos").glob("*.png"))
    for path in photos:
        add("train", 1, features(cv2.imread(str(path)), "photo"))

    # Ordinary vehicles in moving traffic. Limit repeats of the same vehicle.
    traffic, used = {}, {}
    for path in sorted((root/"traffic-crops").glob("*.jpg")):
        split = traffic_split(path.stem)
        if split is None:
            continue
        values = features(cv2.imread(str(path)), "traffic")
        traffic.setdefault(split, []).append((path.stem, values[0]))
        track = path.stem.rsplit("__", 1)[0]
        used[track] = used.get(track, 0) + 1
        if track.startswith("delhi"):
            # Goods trucks with painted boards above the cab. Few examples, so count each twice.
            add(split, 0, np.concatenate((values, values)))
        elif split in ("train", "valid") and used[track] <= 3:
            add(split, 0, values)

    xt, yt = map(np.asarray, data["train"])
    xv, yv = map(np.asarray, data["valid"])
    weights, bias, epoch = fit(xt, yt, xv, yv)
    roof_weights, roof_bias, roof_epoch = fit(xt[:, 1280:]*2**.5, yt, xv[:, 1280:]*2**.5, yv)
    head = dict(weights=weights, bias=bias, roof_weights=roof_weights, roof_bias=roof_bias,
                roof_threshold=np.array(.5))
    valid_scores = combine(xv, head)
    # Lowest cutoff per service that alerts on at most LIMIT of single ordinary
    # validation samples, before the two-sample confirmation in the tracker.
    threshold = np.array([0., .5, .5, .5])
    best_class = valid_scores.argmax(axis=1)
    for c in (1, 2, 3):
        for cutoff in np.arange(.5, 1.001, .02).round(2):
            threshold[c] = cutoff
            alerts = (valid_scores[:, c] >= cutoff) & (best_class == c)
            if alerts[yv == 0].mean() <= LIMIT:
                break
    threshold = np.maximum(threshold, FLOOR)
    head["threshold"] = threshold
    xe, ye = map(np.asarray, data["test"])
    scores = combine(xe, head)
    moving = {}
    for split, rows in traffic.items():
        p = combine(np.array([f for _, f in rows]), head)
        labels = np.where(p.max(1) >= threshold[p.argmax(1)], p.argmax(1), 0)
        moving[split] = false_alerts([(name, int(c)) for (name, _), c in zip(rows, labels)])
    metrics = dict(classes=NAMES, images=counts, indian_images=indian_counts, ambulance_photos=len(photos),
                   epoch=epoch, roof_epoch=roof_epoch, threshold=threshold.tolist(),
                   validation=report(yv, valid_scores, threshold), test_top1=report(ye, scores, 0),
                   test_at_threshold=report(ye, scores, threshold), ordinary_traffic=moving)
    out.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(out/"responders.npz", **head)
    (out/"metrics.json").write_text(json.dumps(metrics, indent=2)+"\n", encoding="utf-8")
    print(json.dumps(metrics))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=MODELS)
    args = parser.parse_args()
    train(args.data, args.out)

