"use strict";
// Browser version of vision/model.py and vision/tracker.py. Keep the two in step.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Vision = factory();
})(typeof self === "undefined" ? this : self, function () {
  const NAMES = ["Ordinary", "Ambulance", "Fire engine", "Police"];
  const VEHICLES = { 1: "Bicycle", 2: "Car", 3: "Motorbike", 5: "Bus", 7: "Truck" };
  const KINDS = { 1: 5, 2: 0, 3: 1, 5: 3, 7: 4 };
  const HITS = 3;
  const UNUSUAL = 0.3; // least chance of any emergency service when warning lights are lit
  const POOL = "mobilenetv20_features_pool0_fwd";

  // Python rounds halves to the nearest even number.
  function round(x) {
    const f = Math.floor(x);
    return x - f === 0.5 ? f + (f % 2 ? 1 : 0) : Math.round(x);
  }
  // Images are { data: RGBA bytes, width, height }. A region is [x, y, w, h].
  // Bilinear resize with OpenCV's pixel centres. Returns RGB floats in 0-255.
  function resize(image, region, width, height) {
    const [rx, ry, rw, rh] = region,
      { data } = image,
      out = new Float32Array(width * height * 3);
    const axis = (n, size) =>
      Array.from({ length: n }, (_, i) => {
        const s = ((i + 0.5) * size) / n - 0.5,
          a = Math.floor(s);
        if (a < 0) return [0, 0, 0];
        if (a >= size - 1) return [size - 1, size - 1, 0];
        return [a, a + 1, s - a];
      });
    const xs = axis(width, rw),
      ys = axis(height, rh);
    let k = 0;
    for (const [y0, y1, fy] of ys) {
      const top = (ry + y0) * image.width + rx,
        bottom = (ry + y1) * image.width + rx;
      for (const [x0, x1, fx] of xs) {
        const a = (top + x0) * 4,
          b = (top + x1) * 4,
          c = (bottom + x0) * 4,
          d = (bottom + x1) * 4;
        for (let i = 0; i < 3; i++) {
          const upper = data[a + i] + (data[b + i] - data[a + i]) * fx,
            lower = data[c + i] + (data[d + i] - data[c + i]) * fx;
          out[k++] = Math.round(upper + (lower - upper) * fy);
        }
      }
    }
    return out;
  }
  function iou([x, y, w, h], [u, v, p, q]) {
    const overlap =
      Math.max(0, Math.min(x + w, u + p) - Math.max(x, u)) * Math.max(0, Math.min(y + h, v + q) - Math.max(y, v));
    return overlap / (w * h + p * q - overlap);
  }
  function letterbox({ width: w, height: h }) {
    const r = Math.min(640 / w, 640 / h),
      ww = Math.max(1, round(w * r)),
      hh = Math.max(1, round(h * r));
    return { r, ww, hh, left: Math.floor((640 - ww) / 2), top: Math.floor((640 - hh) / 2) };
  }
  function yoloInput(image) {
    const { ww, hh, left, top } = letterbox(image),
      pixels = resize(image, [0, 0, image.width, image.height], ww, hh),
      input = new Float32Array(3 * 640 * 640).fill(114 / 255);
    for (let y = 0, k = 0; y < hh; y++)
      for (let x = 0; x < ww; x++)
        for (let c = 0; c < 3; c++) input[c * 409600 + (y + top) * 640 + x + left] = pixels[k++] / 255;
    return input;
  }
  // `output` is YOLOv8n's 84 x n result: box centre and size, then 80 class scores.
  function boxes(output, image) {
    const n = output.length / 84,
      { r, left, top } = letterbox(image),
      { width: w, height: h } = image,
      found = [];
    for (let i = 0; i < n; i++) {
      let kind = 0,
        score = -1;
      for (let c = 0; c < 80; c++) {
        const s = output[(4 + c) * n + i];
        if (s > score) {
          score = s;
          kind = c;
        }
      }
      if (!VEHICLES[kind] || score < 0.14) continue;
      const cx = output[i],
        cy = output[n + i],
        bw = output[2 * n + i],
        bh = output[3 * n + i];
      const x1 = Math.max(0, round((cx - left - bw / 2) / r)),
        y1 = Math.max(0, round((cy - top - bh / 2) / r)),
        x2 = Math.min(w, round((cx - left + bw / 2) / r)),
        y2 = Math.min(h, round((cy - top + bh / 2) / r));
      if (x2 - x1 < 9 || y2 - y1 < 9) continue;
      found.push([[x1, y1, x2 - x1, y2 - y1], score, kind]);
    }
    found.sort((a, b) => b[1] - a[1]);
    const kept = [];
    for (const d of found) if (kept.every((k) => iou(k[0], d[0]) <= 0.48)) kept.push(d);
    return kept.slice(0, 64);
  }
  function crop([x, y, w, h], image) {
    const a = Math.trunc(0.06 * w),
      b = Math.trunc(0.06 * h),
      left = Math.max(0, x - a),
      top = Math.max(0, y - b);
    return [left, top, Math.min(image.width, x + w + a) - left, Math.min(image.height, y + h + b) - top];
  }
  const roof = ([x, y, w, h]) => [x, y, w, Math.min(h, Math.max(8, round(0.42 * h)))];
  // True when red or amber warning lights are lit on the roof of a vehicle. Lamps have
  // a burnt-out orange or yellow centre, which sunlit red paint does not.
  function siren(image, region) {
    const [x, y, w, h] = roof(region);
    let glow = 0,
      centre = 0;
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        const k = (j * image.width + i) * 4,
          r = image.data[k],
          g = image.data[k + 1],
          b = image.data[k + 2],
          span = r - Math.min(b, g);
        if (r >= 235 && span * 100 >= 43 * r && (g - b) * 2 >= -span && (g - b) * 100 <= 73 * span) glow++;
        if (r >= 250 && g >= 180 && g <= r && b * 100 <= 62 * r) centre++;
      }
    return glow / (w * h) >= 0.05 && centre / (w * h) >= 0.005;
  }
  function encoderInput(image, region) {
    const pixels = resize(image, region, 224, 224),
      input = new Float32Array(pixels.length),
      mean = [0.485, 0.456, 0.406],
      std = [0.229, 0.224, 0.225];
    for (let i = 0; i < 50176; i++)
      for (let c = 0; c < 3; c++) input[c * 50176 + i] = (pixels[i * 3 + c] / 255 - mean[c]) / std[c];
    return input;
  }
  function unit(v) {
    const norm = Math.max(Math.hypot(...v), 1e-8);
    return Float32Array.from(v, (x) => x / norm);
  }
  function probabilities(x, weights, bias) {
    const z = Array.from(bias);
    for (let i = 0; i < x.length; i++) for (let c = 0; c < 4; c++) z[c] += x[i] * weights[i * 4 + c];
    const top = Math.max(...z),
      e = z.map((v) => Math.exp(v - top)),
      sum = e.reduce((a, b) => a + b);
    return e.map((v) => v / sum);
  }
  const plain = (top, head) => 1 - probabilities(top, head.roof_weights, head.roof_bias)[0] < head.roof_threshold;
  function combine(whole, top, head) {
    const both = new Float32Array(2560);
    both.set(whole);
    both.set(top, 1280);
    return probabilities(
      both.map((x) => x / Math.SQRT2),
      head.weights,
      head.bias,
    );
  }
  function readHead(json) {
    const floats = (text) => new Float32Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);
    return { ...json, weights: floats(json.weights), roof_weights: floats(json.roof_weights) };
  }
  // Adds the average-pool features as a second model output. Protobuf merges the
  // appended graph field into the existing graph, so the model file is unchanged.
  function exposePool(bytes) {
    const name = new TextEncoder().encode(POOL),
      field = (tag, body) => [tag, body.length, ...body],
      type = field(0x12, field(0x0a, [0x08, 0x01])),
      graph = field(0x3a, field(0x62, [...field(0x0a, [...name]), ...type]));
    const out = new Uint8Array(bytes.length + graph.length);
    out.set(bytes);
    out.set(graph, bytes.length);
    return out;
  }

  // `yolo` and `encoder` take a Float32Array and resolve to the model's output.
  class Detector {
    constructor(yolo, encoder, head) {
      Object.assign(this, { yolo, encoder, head, threshold: head.threshold });
    }
    async boxes(image) {
      return boxes(await this.yolo(yoloInput(image)), image);
    }
    async classify(image, region, lit) {
      // An ordinary roof cancels the match, which also saves encoding the whole vehicle.
      // Glare can hide the shape of a roof, so lit warning lights skip that check.
      const top = unit(await this.encoder(encoderInput(image, roof(region))));
      if (!lit && plain(top, this.head)) return [1, 0, 0, 0];
      return combine(unit(await this.encoder(encoderInput(image, region))), top, this.head);
    }
  }

  const centre = ([x, y, w, h]) => [x + w / 2, y + h / 2];
  class Track {
    constructor(number, box, t) {
      Object.assign(this, { number, box, last: t, velocity: [0, 0], anchor: centre(box), since: t });
      this.candidate = this.hits = this.responder = this.score = 0;
      this.votes = [0, 0, 0];
      this.sent = null;
    }
    prediction(t) {
      const [x, y, w, h] = this.box,
        [dx, dy] = this.velocity;
      return [x + dx * (t - this.last), y + dy * (t - this.last), w, h];
    }
    async update(image, [box, confidence, vehicle], t, detector) {
      const [cx, cy] = centre(box),
        [ox, oy] = centre(this.box),
        gap = t - this.last,
        small = Math.min(box[2], box[3]);
      if (gap) this.velocity = [(cx - ox) / gap, (cy - oy) / gap];
      if (gap > 1 || Math.hypot(cx - this.anchor[0], cy - this.anchor[1]) > Math.max(3, small * 0.09)) {
        this.anchor = [cx, cy];
        this.since = t;
      }
      this.box = box;
      this.last = t;
      const waiting = t - this.since >= 2;
      if (!this.responder) {
        let label = 0,
          lit = false,
          scores;
        if (small >= 36 && vehicle !== 1 && confidence >= 0.35) {
          const region = crop(box, image);
          lit = siren(image, region);
          scores = await detector.classify(image, region, lit);
          const best = scores.indexOf(Math.max(...scores)),
            services = scores.slice(1);
          if (best && scores[best] >= detector.threshold[best]) label = best;
          else if (lit && 1 - scores[0] >= UNUSUAL)
            label = 1 + services.indexOf(Math.max(...services)); // unsure, but its siren lights are on
        }
        const same = label === this.candidate || (lit && label && this.candidate);
        if (same && gap > 0 && gap <= 1) this.hits++;
        else {
          this.hits = 1;
          this.votes = [0, 0, 0];
        }
        this.candidate = label;
        if (label) this.votes = this.votes.map((v, i) => v + scores[i + 1]);
        // Goods trucks can look like an ambulance for two samples, so ask for three.
        // The service may flicker between samples, so use the best over all of them.
        if (label && this.hits >= HITS) {
          const most = Math.max(...this.votes);
          this.responder = 1 + this.votes.indexOf(most);
          this.score = most / this.hits;
        }
      }
      let event = null;
      if (this.responder && this.sent !== "ems") {
        event = { type: "ems", kind: 5 + this.responder, track: this.number, upgrade: this.sent === "arrival" };
        this.sent = "ems";
      } else if (waiting && !this.sent && !this.candidate) {
        event = { type: "arrival", kind: KINDS[vehicle], track: this.number };
        this.sent = "arrival";
      }
      const label = this.responder; // a match still being checked keeps its vehicle name
      const object = {
        id: this.number,
        box,
        waiting,
        seconds: t - this.since,
        vehicle: VEHICLES[vehicle],
        label: label ? NAMES[label] : VEHICLES[vehicle],
        score: Math.round((label ? this.score : confidence) * 1000) / 1000,
        emergency: !!this.responder,
        pending: !!(this.candidate && !this.responder),
      };
      return [object, event];
    }
  }
  class Tracker {
    constructor() {
      this.tracks = new Map();
      this.serial = 0;
    }
    async process(image, detector, t) {
      const detections = await detector.boxes(image);
      for (const [i, track] of this.tracks) if (t - track.last > 2) this.tracks.delete(i);
      const free = new Set(this.tracks.keys()),
        assigned = new Map();
      for (const high of [true, false]) {
        const pairs = [];
        detections.forEach(([box, confidence], j) => {
          if (confidence >= 0.35 !== high) return;
          for (const i of free) {
            const track = this.tracks.get(i),
              overlap = Math.max(iou(box, track.prediction(t)), iou(box, track.box));
            if (overlap >= (high ? 0.23 : 0.35)) pairs.push([overlap, i, j]);
          }
        });
        pairs.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
        for (const [, i, j] of pairs)
          if (!assigned.has(j) && free.has(i)) {
            assigned.set(j, this.tracks.get(i));
            free.delete(i);
          }
      }
      const objects = [],
        events = [];
      for (const [j, detection] of detections.entries()) {
        if (!assigned.has(j)) {
          if (detection[1] < 0.35) continue;
          const track = new Track(++this.serial, detection[0], t);
          this.tracks.set(this.serial, track);
          assigned.set(j, track);
        }
        const [object, event] = await assigned.get(j).update(image, detection, t, detector);
        objects.push(object);
        if (event) events.push(event);
      }
      return { objects, events, waiting: objects.filter((o) => o.waiting).length };
    }
  }
  return { Detector, Tracker, boxes, resize, crop, roof, siren, round, readHead, exposePool, POOL };
});
