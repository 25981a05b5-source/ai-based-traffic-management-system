"""Two-stage, CPU-only local vision model. All image inputs are OpenCV BGR."""
from pathlib import Path
import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / "models"
NAMES = ("Ordinary", "Ambulance", "Fire engine", "Police")
VEHICLES = {1: "Bicycle", 2: "Car", 3: "Motorbike", 5: "Bus", 7: "Truck"}
KINDS = {1: 5, 2: 0, 3: 1, 5: 3, 7: 4}
cv2.setNumThreads(3)


class Encoder:
    """Extract 1,280 features from the frozen MobileNetV2 average pool."""
    def __init__(self):
        self.net = cv2.dnn.readNetFromONNX(str(MODELS / "mobilenetv2-7.onnx"))
        self.pool = next(x for x in self.net.getLayerNames() if x.endswith("features_pool0_fwd"))

    def __call__(self, image):
        pixels = cv2.resize(image, (224, 224), interpolation=cv2.INTER_LINEAR)
        rgb = cv2.cvtColor(pixels, cv2.COLOR_BGR2RGB).astype(np.float32) / 255
        rgb -= np.array([.485, .456, .406], dtype=np.float32)
        rgb /= np.array([.229, .224, .225], dtype=np.float32)
        self.net.setInput(cv2.dnn.blobFromImage(rgb))
        features = self.net.forward(self.pool).reshape(-1)
        return features / max(float(np.linalg.norm(features)), 1e-8)


def probabilities(x, weights, bias):
    z = x @ weights + bias
    exp = np.exp(z - z.max(axis=-1, keepdims=True))
    return exp / exp.sum(axis=-1, keepdims=True)


def crop(frame, box):
    x, y, w, h = box
    a, b = int(.06*w), int(.06*h)
    return frame[max(0,y-b):y+h+b, max(0,x-a):x+w+a]


def roof(image):
    """Upper strip of a vehicle crop, where a siren light bar and roof sign sit."""
    return image[:max(8, round(.42*len(image)))]


def siren(image):
    """True when red or amber warning lights are lit on the roof of a vehicle crop.
    Lamps have a burnt-out orange or yellow centre, which sunlit red paint does not."""
    b, g, r = np.moveaxis(roof(image).astype(np.int32), -1, 0)
    span = r - np.minimum(b, g)
    glow = (r >= 235) & (span*100 >= 43*r) & ((g-b)*2 >= -span) & ((g-b)*100 <= 73*span)
    centre = (r >= 250) & (g >= 180) & (g <= r) & (b*100 <= 62*r)
    return bool(glow.mean() >= .05 and centre.mean() >= .005)


def describe(encoder, image):
    """Whole-vehicle features followed by roof features, each half unit length."""
    return np.concatenate((encoder(image), encoder(roof(image)))) / 2**.5


def combine(features, head, lit=False):
    """Service probabilities, cancelled when the roof does not look like a responder's.
    Glare can hide the shape of a roof, so lit warning lights skip that check."""
    scores = probabilities(features, head["weights"], head["bias"])
    if lit:
        return scores
    top = probabilities(features[..., 1280:] * 2**.5, head["roof_weights"], head["roof_bias"])
    plain = 1 - top[..., 0] < head["roof_threshold"]
    return np.where(plain[..., None], np.eye(4)[0], scores)


class Detector:
    def __init__(self):
        self.yolo = cv2.dnn.readNetFromONNX(str(MODELS / "yolov8n.onnx"))
        self.encoder = Encoder()
        with np.load(MODELS / "responders.npz", allow_pickle=False) as head:
            self.head = {name: head[name] for name in head.files}
        self.threshold = self.head["threshold"]

    def classify(self, image, lit=False):
        """Same result as combine(describe(...)). The roof goes first, because an ordinary
        roof already settles the answer and saves encoding the whole vehicle."""
        head, top = self.head, self.encoder(roof(image))
        if not lit and 1 - probabilities(top, head["roof_weights"], head["roof_bias"])[0] < head["roof_threshold"]:
            return np.eye(4)[0]
        return combine(np.concatenate((self.encoder(image), top)) / 2**.5, head, lit)

    def boxes(self, frame, *, people=False):
        h,w = frame.shape[:2]
        r = min(640/w, 640/h)
        ww,hh = max(1, round(w*r)), max(1, round(h*r))
        left,top = (640-ww)//2,(640-hh)//2
        padded = np.full((640,640,3),114,dtype=np.uint8)
        padded[top:top+hh,left:left+ww] = cv2.resize(frame,(ww,hh))
        self.yolo.setInput(cv2.dnn.blobFromImage(padded,1/255.,swapRB=True))
        rows = self.yolo.forward()[0].T
        kinds = rows[:,4:].argmax(1)
        scores = rows[np.arange(len(rows)), 4+kinds]
        wanted = list(VEHICLES) + ([0] if people else [])
        keep = np.where(np.isin(kinds, wanted) & (scores>=.14))[0]
        boxes,probs,ids=[],[],[]
        for i in keep:
            cx,cy,bw,bh=rows[i,:4]
            x1,y1=max(0,round((cx-left-bw/2)/r)), max(0,round((cy-top-bh/2)/r))
            x2,y2=min(w,round((cx-left+bw/2)/r)), min(h,round((cy-top+bh/2)/r))
            if x2-x1<9 or y2-y1<9: continue
            boxes.append([x1,y1,x2-x1,y2-y1])
            probs.append(float(scores[i]))
            ids.append(int(kinds[i]))
        indices = cv2.dnn.NMSBoxes(boxes,probs,.14,.48)
        return [(boxes[i],probs[i],ids[i]) for i in np.asarray(indices).reshape(-1)[:64]]

