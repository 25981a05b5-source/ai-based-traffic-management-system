"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { trackSample, summarize } = require("../frontend/js/tracking.js");
const car = (x, lane = 1, label = "Car") => ({ box: [x, 10, 40, 30], lane, label });
function sequence(frames) {
  let previous,
    id = 0;
  return frames.map((objects, i) => (previous = trackSample({ objects, ms: i * 500 }, previous, () => ++id)));
}

test("A stopped vehicle waits after 2 s and counts in its own lane", () => {
  const result = sequence(Array.from({ length: 6 }, (_, i) => [car(60, 2), car(200 + i * 30, 3, "Bus")]));
  assert.equal(summarize(result[3].objects, 3).waiting, 0);
  const s = summarize(result[5].objects, 3);
  assert.deepEqual(s.lanes, [
    { moving: 0, waiting: 0 },
    { moving: 0, waiting: 1 },
    { moving: 1, waiting: 0 },
  ]);
  assert.deepEqual([s.total, s.waiting, s.longest], [2, 1, 2.5]);
  assert.deepEqual(s.types, { Car: 1, Bus: 1 });
});

test("Slow movement and missing observations reset the wait", () => {
  const frames = [0, 2, 4, 6, 8, 8, 8, 8, 8].map((x) => [car(x)]);
  frames.push([], [car(8)]);
  const result = sequence(frames);
  assert.equal(summarize(result[4].objects, 1).waiting, 0);
  assert.equal(summarize(result[8].objects, 1).waiting, 1);
  assert.equal(summarize(result[10].objects, 1).longest, 0);
  assert.notEqual(result[10].objects[0].id, result[8].objects[0].id);
});

test("Each vehicle keeps one identity", () => {
  const [first, second] = sequence([[car(50)], [car(56), car(49)]]);
  assert.equal(second.objects[1].id, first.objects[0].id);
  assert.notEqual(second.objects[0].id, second.objects[1].id);
});
