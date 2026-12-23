"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Tracker, boxes, resize, roof, siren, round, readHead } = require("../frontend/js/vision-core.js");
const image = { data: new Uint8ClampedArray(640 * 640 * 4), width: 640, height: 640 };
const mock = (scores, vehicle = 2) => ({
  threshold: [0, 0.8, 0.58, 0.5],
  boxes: async () => [[[100, 100, 80, 60], 0.9, vehicle]],
  classify: async () => scores,
});
async function play(detector, times) {
  const tracker = new Tracker(),
    out = [];
  for (const t of times) out.push(await tracker.process(image, detector, t));
  return out;
}

test("Emergency matches confirm on the third sample and keep the vehicle name until then", async () => {
  const strong = await play(mock([0.05, 0.95, 0, 0]), [0, 1, 2]);
  assert.deepEqual(strong.map((r) => r.events), [[], [], [{ type: "ems", kind: 6, track: 1, upgrade: false }]]);
  assert.ok(strong[0].objects[0].pending);
  assert.deepEqual(strong.map((r) => r.objects[0].label), ["Car", "Car", "Ambulance"]);
});

test("Lit siren lights settle an unsure match, but red paint does not", async () => {
  const roofed = (r, g, b) => {
    const lamp = { ...image, data: new Uint8ClampedArray(image.data) };
    for (let y = 100; y < 110; y++)
      for (let x = 110; x < 170; x++) lamp.data.set(x % 6 ? [255, 60, 40, 255] : [r, g, b, 255], (y * 640 + x) * 4);
    return lamp;
  };
  const lights = roofed(255, 220, 90),
    paint = roofed(255, 60, 40),
    region = [100, 100, 80, 60];
  assert.ok(siren(lights, region));
  assert.ok(!siren(paint, region));
  const kinds = async (picture, ...samples) => {
    const tracker = new Tracker(),
      detector = mock(null),
      out = [];
    for (const [t, scores] of samples.entries()) {
      detector.classify = async () => scores;
      out.push(...(await tracker.process(picture, detector, t)).events.filter((e) => e.type === "ems"));
    }
    return out.map((e) => e.kind);
  };
  const unsure = [[0.5, 0.1, 0.39, 0.01], [0.6, 0.21, 0.18, 0.01], [0.5, 0.1, 0.39, 0.01]];
  assert.deepEqual(await kinds(lights, ...unsure), [7]);
  assert.deepEqual(await kinds(paint, ...unsure), []);
  assert.deepEqual(await kinds(lights, ...unsure.map(() => [0.8, 0.1, 0.1, 0])), []);
});

test("A still vehicle is reported once after two seconds", async () => {
  const result = await play(mock([1, 0, 0, 0], 5), [0, 1, 2, 3]);
  assert.deepEqual(result.map((r) => r.waiting), [0, 0, 1, 1]);
  assert.deepEqual(result.flatMap((r) => r.events), [{ type: "arrival", kind: 3, track: 1 }]);
});

test("Detections are decoded, limited to vehicles and merged when they overlap", () => {
  const n = 4,
    output = new Float32Array(84 * n);
  [[100, 100, 50, 40, 2, 0.9], [102, 101, 50, 40, 2, 0.6], [300, 300, 60, 60, 0, 0.95], [400, 200, 80, 60, 7, 0.4]].forEach(
    ([x, y, w, h, kind, score], i) => {
      [x, y, w, h].forEach((v, k) => (output[k * n + i] = v));
      output[(4 + kind) * n + i] = score;
    },
  );
  const found = boxes(output, image);
  assert.deepEqual(found.map((d) => [d[0], d[2]]), [
    [[75, 80, 50, 40], 2],
    [[360, 170, 80, 60], 7],
  ]);
});

test("Image helpers match the Python version", () => {
  assert.deepEqual([0.5, 1.5, 2.5, 2.6].map(round), [0, 2, 2, 3]);
  assert.deepEqual(roof([5, 6, 100, 100]), [5, 6, 100, 42]);
  const two = { data: new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255]), width: 2, height: 1 };
  assert.deepEqual([...resize(two, [0, 0, 2, 1], 4, 1)].filter((_, i) => i % 3 === 0), [0, 25, 75, 100]);
  const head = readHead(JSON.parse(fs.readFileSync(path.join(__dirname, "../models/responders.json"), "utf8")));
  assert.deepEqual([head.weights.length, head.roof_weights.length], [10240, 5120]);
});
