"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Simulation } = require("../frontend/js/engine.js");
const { Report } = require("../frontend/js/report.js");
function play(inputs, seconds) {
  const sim = new Simulation({ external: true }),
    report = new Report(),
    node = sim.ai.nodes[0];
  for (let t = 0; t < seconds; t++) {
    for (const [at, d, type, kind] of inputs)
      if (at === t) {
        sim.add({ type, kind, j: 0, d });
        report.seen(d, 1, 1);
        if (type === "ems") report.alert(t + 1, d, kind);
      }
    const queues = node.q.map((q) => q.length);
    sim.tick();
    report.decide(sim.t, node, queues);
  }
  return { report, node };
}

test("An ambulance produces amber, all red and green messages for its road", () => {
  const { report, node } = play([[0, 0, "arrival", 0], [0, 0, "arrival", 0], [0, 0, "arrival", 0], [3, 1, "ems", 6]], 12);
  assert.deepEqual(
    report.messages.map((m) => [m.time, m.command, m.reason]),
    [
      [1, "Turn North green", "3 vehicles waiting on North"],
      [4, "Turn North amber", "Ambulance detected on East"],
      [7, "Turn all roads red", "Clearing the junction before the next green"],
      [9, "Turn East green", "Ambulance detected on East"],
    ],
  );
  assert.deepEqual(report.messages[3].signals, { North: "red", East: "green", South: "red", West: "red" });
  assert.equal(report.headline(), "Ambulance detected on East at 00:04. East turned green 5 seconds later.");
  assert.equal(report.pending(node), false);
});

test("A queue on the green road keeps it green, and another road waits its turn", () => {
  const { report } = play([[2, 0, "arrival", 0]], 5);
  assert.deepEqual(report.messages.map((m) => m.command), ["Turn North green", "Keep North green"]);
  const early = play([[2, 2, "arrival", 0]], 4);
  assert.equal(early.report.pending(early.node), true);
  const later = play([[2, 2, "arrival", 0]], 20);
  assert.ok(later.report.messages.some((m) => m.command === "Turn South green"));
  assert.equal(later.report.pending(later.node), false);
  assert.equal(later.report.headline(), "1 vehicle waiting on South. The software gave South green at 00:14.");
});

test("Moving traffic is reported without claiming a queue", () => {
  const report = new Report();
  report.seen(0, 14, 0);
  assert.match(report.headline(), /kept moving/);
  assert.match(report.text(), /North: up to 14 in view, 0 waiting/);
});
