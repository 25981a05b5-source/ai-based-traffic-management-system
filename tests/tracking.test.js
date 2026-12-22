"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { trackViews, summarize } = require("../tracking.js");
const car = (x, area = "inbound") => ({ box: [x, 10, 40, 30], area, label: "Car" });
function sequence(frames) {
  let previous,
    id = 0;
  return frames.map((views, i) => {
    previous = trackViews({ views, ms: i * 500 }, previous, () => ++id);
    return previous;
  });
}

test("Queue starts after 2 s, with no extra arrivals from overlapping cameras", () => {
  const samples = sequence(
    Array.from({ length: 6 }, () => [
      [car(40, "junction")],
      [car(60)],
      [car(110, "person")],
      [car(10, "junction")],
    ]),
  );
  assert.equal(summarize(samples[3].views).waiting, 0);
  const result = summarize(samples[5].views);
  assert.equal(result.incoming, 1);
  assert.equal(result.waiting, 1);
  assert.equal(result.longest, 2.5);
  assert.deepEqual(
    result.lanes.map((l) => l.waiting),
    [0, 1, 0, 0],
  );
  assert.ok(result.crossing && result.stopped && result.pedestrians);
});

test("Slow movement, missing observations and crossing reset approach wait", () => {
  const frames = [0, 2, 4, 6, 8, 8, 8, 8, 8].map((x) => [[car(x)], [], [], []]);
  frames.push([[car(9, "junction")], [], [], []], [[], [], [], []], [[car(9)], [], [], []]);
  const result = sequence(frames);
  assert.equal(summarize(result[4].views).waiting, 0);
  assert.equal(summarize(result[8].views).waiting, 1);
  assert.equal(summarize(result[9].views).incoming, 0);
  assert.equal(summarize(result[11].views).longest, 0);
  assert.notEqual(result[11].views[0][0].id, result[9].views[0][0].id);
});

test("Association is one-to-one and isolated between approaches", () => {
  const frames = sequence([
    [[car(50)], [], [], []],
    [[car(56), car(49)], [], [car(49)], []],
  ]);
  const ids = frames[1].views.flat().map((o) => o.id);
  assert.equal(ids[1], frames[0].views[0][0].id);
  assert.equal(new Set(ids).size, 3);
});
