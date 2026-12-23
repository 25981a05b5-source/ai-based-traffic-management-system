"""Per-approach two-pass IoU tracker. All timestamps are in media seconds."""
from math import hypot

from .model import KINDS, NAMES, VEHICLES, crop, siren

HITS = 3
UNUSUAL = .3  # least chance of any emergency service when warning lights are lit


def iou(a, b):
    x, y, w, h = a
    u, v, p, q = b
    overlap = max(0, min(x+w, u+p)-max(x, u)) * max(0, min(y+h, v+q)-max(y, v))
    return overlap / (w*h + p*q - overlap)


def centre(box):
    x, y, w, h = box
    return x+w/2, y+h/2


class Track:
    def __init__(self, number, box, t, limit=1):
        self.limit = limit  # longest gap in seconds that still counts as consecutive
        self.number, self.box, self.last = number, box, t
        self.velocity = (0, 0)
        self.anchor, self.since = centre(box), t
        self.candidate = self.hits = self.responder = 0
        self.score = 0
        self.votes = [0, 0, 0]
        self.sent = None

    def prediction(self, t):
        x, y, w, h = self.box
        dx, dy = self.velocity
        return [x+dx*(t-self.last), y+dy*(t-self.last), w, h]

    def update(self, frame, detection, t, detector):
        box, confidence, vehicle = detection
        cx, cy = centre(box)
        ox, oy = centre(self.box)
        gap = t - self.last
        if gap:
            self.velocity = ((cx-ox)/gap, (cy-oy)/gap)
        if gap > self.limit or hypot(cx-self.anchor[0], cy-self.anchor[1]) > max(3, min(box[2:])*.09):
            self.anchor, self.since = (cx, cy), t
        self.box, self.last = box, t
        waiting = t - self.since >= 2
        if not self.responder:
            label, lit, scores = 0, False, None
            # Don't infer a service from a tiny crop, a weak match, or a bicycle.
            if min(box[2:]) >= 36 and vehicle != 1 and confidence >= .35:
                image = crop(frame, box)
                lit = siren(image)
                scores = detector.classify(image, lit)
                best = int(scores.argmax())
                if best and float(scores[best]) >= detector.threshold[best]:
                    label = best
                elif lit and 1-float(scores[0]) >= UNUSUAL:
                    label = 1 + int(scores[1:].argmax())  # unsure, but its siren lights are on
            same = label == self.candidate or (lit and label and self.candidate)
            if same and 0 < gap <= self.limit:
                self.hits += 1
            else:
                self.hits, self.votes = 1, [0, 0, 0]
            self.candidate = label
            if label:
                self.votes = [v+float(s) for v, s in zip(self.votes, scores[1:])]
            # Goods trucks can look like an ambulance for two samples, so ask for three.
            if label and self.hits >= HITS:
                # The service may flicker between samples, so use the best over all of them.
                self.responder = 1 + self.votes.index(max(self.votes))
                self.score = max(self.votes)/self.hits

        event = None
        if self.responder and self.sent != "ems":
            event = dict(type="ems", kind=5+self.responder, track=self.number, upgrade=self.sent=="arrival")
            self.sent = "ems"
        elif waiting and not self.sent and not self.candidate:
            event = dict(type="arrival", kind=KINDS[vehicle], track=self.number)
            self.sent = "arrival"

        label = self.responder  # a match still being checked keeps its vehicle name
        return dict(id=self.number, box=box, waiting=waiting, seconds=t-self.since,
                    vehicle=VEHICLES[vehicle],
                    label=NAMES[label] if label else VEHICLES[vehicle],
                    score=round(self.score if label else confidence, 3),
                    emergency=bool(self.responder), pending=bool(self.candidate and not self.responder)), event


class Tracker:
    def __init__(self, limit=1):
        self.limit = limit
        self.tracks = {}
        self.serial = 0

    def process(self, frame, detector, t):
        detections = detector.boxes(frame)
        self.tracks = {i: obj for i, obj in self.tracks.items() if t-obj.last <= 2*self.limit}
        free = set(self.tracks)
        assignments = {}
        # Associate strong detections first, then recover weak matches to existing tracks.
        for high in (True, False):
            pairs = []
            for j, (box, confidence, _) in enumerate(detections):
                if (confidence >= .35) != high:
                    continue
                for i in free:
                    obj = self.tracks[i]
                    overlap = max(iou(box, obj.prediction(t)), iou(box, obj.box))
                    if overlap >= (.23 if high else .35):
                        pairs.append((overlap, i, j))
            for _, i, j in sorted(pairs, reverse=True):
                if j not in assignments and i in free:
                    assignments[j] = self.tracks[i]
                    free.remove(i)
        objects, events = [], []
        for j, detection in enumerate(detections):
            if j not in assignments:
                if detection[1] < .35:
                    continue
                self.serial += 1
                assignments[j] = self.tracks[self.serial] = Track(self.serial, detection[0], t, self.limit)
            obj, event = assignments[j].update(frame, detection, t, detector)
            objects.append(obj)
            if event:
                events.append(event)
        return dict(objects=objects, events=events, waiting=sum(o["waiting"] for o in objects))

