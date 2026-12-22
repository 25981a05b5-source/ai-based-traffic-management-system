const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  Simulation,
  defaults,
  presets,
  amber,
  allRed,
  lightFor,
  waitTarget,

  turns,
} = require("../frontend/js/engine");
const J = require("../frontend/js/junction");
const car = (t, j, d, kind = 0) => ({ type: "arrival", t, j, d, kind });
const quiet = (events) => new Simulation({ external: true, events });
const batch = (n, d) => Array.from({ length: n }, () => car(0, 0, d));

test("opposite queues are served separately and the longest starts", () => {
  const sim = quiet([...batch(7, 0), ...batch(8, 2), ...batch(2, 3)]).run(1);
  assert.deepEqual(
    sim.ai.nodes[0].q.map((q) => q.length),
    [7, 0, 7, 2],
  );
  assert.deepEqual(sim.snapshot().signals[0].lights, ["red", "red", "green", "red"]);
  assert.equal(sim.ai.exits, 1);
  assert.equal(sim.ai.wait, 16);
  assert.equal(sim.ai.peak, 8);
  assert.equal(sim.ai.metrics().wait, 16 / 17);
  assert.equal(sim.ai.personWait, 32);
  assert.equal(sim.ai.stops, 16);
  sim.run(90);
  assert.equal(sim.ai.exits, 17);
});

test("fixed signal cycles north, east, south, west individually", () => {
  const sim = quiet([]);
  for (let d = 0; d < 4; d++) {
    sim.tick();
    assert.equal(sim.fixed.nodes[0].direction, d);
    sim.run(defaults.fixed + amber + allRed - 1);
  }
});

test("an officer can select any one of the four lanes", () => {
  for (let d = 0; d < 4; d++) {
    const sim = quiet([{ type: "manual", t: 0, j: 0, direction: d }]).run(1);
    assert.equal(sim.snapshot().signals[0].lights[d], "green");
    assert.equal(sim.snapshot().signals[0].lights.filter((x) => x === "green").length, 1);
  }
});

test("all simulated presets conserve vehicles and respect signal timing under stress", () => {
  for (const scenario of Object.keys(presets)) {
    const sim = new Simulation({ scenario });
    const last = sim.networks.map(() => [null]);
    const options = sim.options;
    for (let t = 0; t < 1200; t++) {
      if (t === 42) sim.add({ type: "volume", value: 170 });
      if (t === 75) sim.add({ type: "ems", j: 0, d: 3, kind: 7 });
      if (t === 128) sim.add({ type: "lane", j: 0, d: 3, closed: true });
      if (t === 300) sim.add({ type: "volume", value: 40 });
      if (t === 423) sim.add({ type: "lane", j: 0, d: 3, closed: false });
      sim.tick();
      assert.equal(sim.ai.entries, sim.fixed.entries);
      assert.equal(sim.ai.walkCount, sim.fixed.walkCount);
      sim.networks.forEach((net, k) => {
        assert.equal(net.entries, net.exits + net.metrics().queued);
        net.nodes.forEach((node, j) => {
          assert.equal(net.nodes.length, 1);
          const lights = node.q.map((_, d) => lightFor(node, d));
          assert.equal(lights.filter((l) => l === "green").length, node.phase === "green" ? 1 : 0);
          assert.ok(net.movements.filter((m) => m.t === t).length <= 1);
          const old = last[k][j];
          if (!old || old.phase !== node.phase) {
            if (old) {
              const duration = t - old.t;
              if (old.phase === "green") {
                assert.equal(node.phase, "amber");
                if (node.closed[old.direction]) assert.ok(duration > 0);
                else if (k === 1) assert.equal(duration, options.fixed);
                else if (node.forced === "emergency") {
                  assert.ok(duration > 0 && duration <= options.max);
                  assert.ok(net.priority());
                  assert.notEqual(net.priority().d, old.direction);
                } else assert.ok(duration >= options.min && duration <= options.max);
              }
              if (old.phase === "amber") {
                assert.equal(node.phase, "red");
                assert.equal(duration, amber);
              }
              if (old.phase === "red") {
                assert.ok(["green", "walk"].includes(node.phase));
                assert.equal(duration, allRed);
              }
              if (old.phase === "walk") {
                assert.equal(node.phase, "red");
                assert.equal(duration, old.duration);
              }
            }
            last[k][j] = { phase: node.phase, t, duration: node.duration, direction: node.direction };
          } else assert.equal(old.direction, node.direction);
          for (const m of net.movements.filter((m) => m.j === j && m.t === t)) {
            assert.equal(node.phase, "green");
            assert.equal(m.d, node.direction);
            assert.ok(!node.closed[m.d]);
          }
        });
      });
    }
  }
});

test("each of the four entrances serves exactly one junction", () => {
  for (let d = 0; d < 4; d++) {
    const sim = quiet([car(0, 0, d)]).run(1);
    assert.equal(sim.ai.exits, 1);
    assert.equal(sim.ai.entries, 1);
    assert.equal(sim.snapshot().signals.length, 1);
    assert.deepEqual(sim.snapshot().signals[0].queues, [0, 0, 0, 0]);
  }
});

test("a closed lane cannot discharge until reopened, even with priority", () => {
  const sim = quiet(batch(4, 0));
  sim.add({ type: "lane", j: 0, d: 0, closed: true });
  sim.add({ type: "ems", j: 0, d: 0, kind: 6 });
  sim.run(10);
  for (const net of sim.networks) assert.equal(net.exits, 0);
  sim.add({ type: "lane", j: 0, d: 0, closed: false });
  sim.run(180);
  for (const net of sim.networks) assert.equal(net.exits, 5);
});

test("all blocked means all red until one lane opens", () => {
  const sim = quiet([0, 1, 2, 3].map((d) => ({ type: "lane", j: 0, d, t: 0, closed: true }))).run(30);
  for (const net of sim.networks) assert.equal(net.nodes[0].phase, "red");
  sim.add({ type: "lane", j: 0, d: 2, closed: false });
  sim.run(2);
  for (const net of sim.networks) assert.equal(lightFor(net.nodes[0], 2), "green");
});

test("pedestrian clearance survives officer and emergency requests", () => {
  const sim = quiet([{ type: "walk", j: 0, slow: true, t: 0 }]).run(1);
  assert.equal(sim.ai.nodes[0].phase, "walk");
  sim.add({ type: "manual", j: 0, direction: 0 });
  sim.add({ type: "ems", j: 0, d: 3, kind: 6 });
  sim.run(17);
  assert.equal(sim.ai.nodes[0].phase, "walk");
  sim.run(2);
  assert.equal(sim.ai.nodes[0].phase, "red");
  sim.tick();
  assert.equal(sim.ai.nodes[0].direction, 3);
  sim.run(15);
  assert.equal(sim.ai.emsTimes.length, 1);
  assert.equal(sim.ai.nodes[0].direction, 0);
  assert.equal(sim.fixed.nodes[0].manual, null);
  sim.add({ type: "manual", j: 0, direction: null });
  assert.ok(sim.ai.nodes[0].recover > sim.t);
});

test("multiple emergency vehicles clear while ordinary vehicles remain accounted for", () => {
  const sim = quiet(batch(32, 3));
  sim.add({ type: "ems", kind: 6, j: 0, d: 3 });
  sim.add({ type: "ems", kind: 8, j: 0, d: 1 });
  sim.run(110);
  assert.equal(sim.ai.emsTimes.length, 2);
  assert.equal(sim.ai.emergencies.size, 0);
  assert.equal(sim.ai.exits, 34);
});

test("scheduled inputs replay exactly, including an input at time zero", () => {
  const sim = new Simulation({ seed: 17 });
  sim.add({ type: "inflow", values: [300, 0, 300, 0] });
  sim.run(51);
  sim.add({ type: "volume", value: 140 });
  sim.run(2);
  sim.add({ type: "ems", kind: 8, j: 0, d: 1 });
  sim.run(120);
  sim.add({ type: "walk", slow: true, j: 0 });
  sim.run(750);
  const replay = new Simulation(JSON.parse(JSON.stringify(sim.config()))).run(sim.t);
  assert.deepEqual(replay.snapshot(), sim.snapshot());
  assert.deepEqual(replay.ai.log, sim.ai.log);
  assert.ok(sim.model.errors.every((e) => Number.isFinite(e.actual)));
});

test("the forecast updates from observed arrivals without reading future events", () => {
  const quietRun = quiet([]),
    busy = quiet(Array.from({ length: 300 }, (_, t) => car(t, 0, 0)));
  assert.deepEqual(busy.model.short, quietRun.model.short);
  busy.run(300);
  quietRun.run(300);
  assert.ok(busy.model.short[0] > quietRun.model.short[0]);
  assert.equal(busy.model.errors[0].actual, 300);
  assert.equal(quietRun.model.errors[0].actual, 0);
});

test("invalid settings, corrupt events and unknown junctions are rejected", () => {
  assert.throws(() => new Simulation({ options: { ...defaults, min: 31 } }));
  assert.throws(() => new Simulation({ options: { ...defaults, fixed: 91 } }));
  assert.throws(() => quiet([car(-1, 1, 1)]));
  assert.throws(() => quiet([car(2, 1, 3)]));
  assert.throws(() => quiet([{ type: "manual", j: 0, direction: 4, t: 0 }]));
  assert.throws(() => quiet([{ type: "inflow", values: [2], t: 2 }]));
  assert.throws(() => quiet([{ type: "ems", j: 0, d: 0, kind: 1, t: 0 }]));
});

const officer = (allowed, next = null) => ({ type: "officer", j: 0, allowed, next });

test("the officer can hold all lanes, pick the next green and return control", () => {
  const sim = quiet([0, 1, 2, 3].flatMap((d) => batch(10, d))).run(2);
  const n = sim.ai.nodes[0];
  sim.add(officer([false, false, false, false]));
  const baseline = sim.ai.exits;
  assert.equal(n.phase, "amber");
  sim.add({ type: "ems", kind: 6, j: 0, d: 3, turn: "left" });
  sim.run(112);
  assert.equal(n.phase, "red");
  assert.equal(sim.ai.exits, baseline + 1);
  assert.deepEqual(sim.ai.emsTimes, [amber + allRed]);
  assert.deepEqual(n.manual.allowed, [false, false, false, false]);
  assert.equal(sim.ai.priority(), null);
  assert.ok(sim.ai.metrics().wait > waitTarget);
  assert.equal(sim.ai.waitStatus(), "officer");
  assert.equal(sim.fixed.waitStatus(), "fixed");
  assert.equal(sim.fixed.nodes[0].manual, null);
  assert.ok(sim.fixed.exits > baseline);
  sim.add(officer([true, true, true, false], 2));
  sim.run(2);
  assert.equal(lightFor(n, 2), "green");
  assert.equal(n.manual.next, null);
  sim.add(officer([true, true, false, false], 1));
  assert.equal(n.phase, "amber");
  sim.run(amber + allRed);
  assert.equal(n.phase, "red");
  sim.tick();
  assert.equal(lightFor(n, 1), "green");
  sim.add({ type: "manual", j: 0, direction: null });
  assert.equal(sim.ai.waitStatus(), "over");
  assert.equal(sim.ai.priority(), null);
  assert.ok(n.recover > sim.t);
  assert.deepEqual(new Simulation(sim.config()).run(sim.t).snapshot(), sim.snapshot());
});

test("officer holds and next requests cannot cancel pedestrian time or open a closure", () => {
  const sim = quiet([{ type: "walk", j: 0, t: 0, slow: true }]).run(1);
  const n = sim.ai.nodes[0];
  sim.add(officer([true, true, true, true], 1));
  sim.add({ type: "lane", j: 0, d: 1, closed: true });
  sim.add(car(0, 0, 2));
  sim.run(17);
  assert.equal(n.phase, "walk");
  assert.equal(n.manual.next, null);
  sim.run(allRed + 1);
  assert.equal(lightFor(n, 2), "green");
  assert.equal(lightFor(n, 1), "red");
});

test("officer rotation serves only permitted lanes, never two together", () => {
  const sim = quiet([0, 1, 2, 3].flatMap((d) => batch(7, d)));
  sim.add(officer([true, false, true, false]));
  for (let i = 0; i < 80; i++) {
    sim.tick();
    const lights = sim.snapshot().signals[0].lights;
    assert.ok(lights.filter((s) => s === "green").length <= 1);
    assert.equal(lights[1], "red");
    assert.equal(lights[3], "red");
  }
  assert.deepEqual(sim.snapshot().signals[0].queues, [0, 7, 0, 7]);
  sim.add(officer([true, true, true, true]));
  sim.run(100);
  assert.deepEqual(sim.snapshot().signals[0].queues, [0, 0, 0, 0]);
});

test("AI warns before exceeding 90 seconds, retains actual wait and recovers", () => {
  const sim = quiet([car(0, 0, 0)]);
  sim.add({ type: "lane", j: 0, d: 0, closed: true });
  sim.run(42);
  assert.equal(sim.ai.waitStatus(), "protect");
  sim.run(48);
  assert.equal(sim.ai.waitStatus(), "protect");
  assert.equal(sim.ai.metrics().wait, 90);
  sim.tick();
  assert.equal(sim.ai.metrics().wait, 91);
  assert.equal(sim.ai.waitStatus(), "over");
  sim.add({ type: "lane", j: 0, d: 0, closed: false });
  sim.run(4);
  sim.add(car(0, 0, 0));
  sim.run(4);
  assert.equal(sim.ai.waitStatus(), "normal");
  assert.equal(sim.ai.metrics().queued, 0);
});

test("every default preset stays within the 90 s running average for 30 minutes", () => {
  assert.equal(waitTarget, 90);
  for (const scenario of Object.keys(presets)) {
    for (const seed of [413, ...Array.from({ length: 120 }, (_, i) => i + 1)]) {
      const sim = new Simulation({ scenario, seed });
      for (let t = 0; t < 1800; t++) {
        sim.tick();
        if (sim.ai.wait > waitTarget * sim.ai.entries)
          assert.fail(scenario + " seed " + seed + " at " + sim.t + " s exceeded the wait target");
      }
    }
  }
});

test("routes replay deterministically on both strategies, including imported turns", () => {
  const sim = quiet([0, 1, 2, 3].flatMap((d) => turns.map((turn) => ({ ...car(0, 0, d), turn }))));
  for (const net of sim.networks)
    for (const q of net.nodes[0].q)
      assert.deepEqual(
        q.map((v) => v.turn),
        turns,
      );
  const randomRun = quiet(batch(100, 0));
  const queues = randomRun.networks.map((net) => net.nodes[0].q[0].map((v) => v.turn));
  assert.equal(new Set(queues[0]).size, 3);
  assert.deepEqual(queues[0], queues[1]);
  assert.deepEqual(
    new Simulation(randomRun.config()).ai.nodes[0].q[0].map((v) => v.turn),
    queues[0],
  );
  sim.add({ type: "ems", j: 0, d: 0, kind: 6, turn: "right" });
  sim.tick();
  assert.equal(sim.ai.movements[0].v.turn, "right");
  assert.equal(sim.ai.movements[0].v.kind, 6);
  assert.equal(sim.ai.nodes[0].q[0][0].turn, "left");
  assert.equal(sim.fixed.movements[0].v.turn, "left");
  assert.equal(sim.fixed.nodes[0].q[0].at(-1).turn, "right");
});

test("all 24 normal and priority paths stay continuous between the intended left-hand lanes", () => {
  for (const d of [0, 1, 2, 3])
    for (const [i, turn] of turns.entries())
      for (const emergency of [true, false]) {
        const { length, out } = J.curve(d, turn, emergency);
        assert.equal(out, (d + i + 1) % 4);
        const a = J.point(d, J.stop, J.lane(d, emergency));
        const b = J.point(out, J.stop, -J.lane(out));
        assert.deepEqual(J.pose(d, turn, 0, emergency), a);
        const end = J.pose(d, turn, length, emergency);
        assert.equal(end.x, b.x);
        assert.equal(end.z, b.z);
        let previous = J.pose(d, turn, -50, emergency);
        for (let step = -199; step <= 4 * (length + 50); step++) {
          const p = J.pose(d, turn, step / 4, emergency);
          const dist = Math.hypot(previous.x - p.x, previous.z - p.z);
          assert.ok(dist > 0.14 && dist < 0.42, "continuous travel " + d + turn + " " + dist);
          assert.ok(Math.cos(previous.yaw - p.yaw) > 0.97);
          previous = p;
        }
      }
});

test("each responder preempts an opposing green and bypasses a long queue after full clearance", () => {
  for (const kind of [6, 7, 8])
    for (const d of [0, 1, 2, 3]) {
      const from = (d + 1) % 4;
      const sim = quiet([...batch(45, from), ...batch(30, d)]).run(1);
      assert.equal(sim.ai.nodes[0].direction, from);
      sim.add({ type: "ems", j: 0, kind, d, turn: "right" });
      const request = sim.ai.priority().v;
      const order = sim.ai.nodes[0].q[d].slice(1).map((v) => v.id);
      assert.equal(sim.snapshot().signals[0].emergency.state, "requested");
      for (let i = 0; i < amber + allRed; i++) {
        sim.tick();
        assert.equal(sim.ai.nodes[0].phase, i < amber ? "amber" : "red");
        assert.equal(sim.ai.exits, 1);
      }
      sim.tick();
      assert.equal(sim.ai.movements.at(-1).v.id, request.id);
      assert.equal(sim.ai.nodes[0].direction, d);
      assert.deepEqual(sim.ai.emsTimes, [amber + allRed]);
      assert.deepEqual(
        sim.ai.nodes[0].q[d].map((v) => v.id),
        order,
      );
      assert.equal(sim.ai.emergencyState().state, "crossing");
      assert.equal(sim.fixed.emsTimes.length, 0);
      assert.ok(sim.ai.nodes[0].recover > sim.t);
    }
});

test("open emergencies keep arrival order and a blocked responder waits for reopening", () => {
  const sim = quiet(batch(18, 0));
  sim.add({ type: "lane", j: 0, d: 3, closed: true });
  for (const [kind, d] of [
    [6, 3],
    [7, 0],
    [8, 2],
    [6, 0],
  ])
    sim.add({ type: "ems", j: 0, kind, d });
  const released = [];
  for (let t = 0; t < 36; t++) {
    if (t === 17) sim.add({ type: "lane", j: 0, d: 3, closed: false });
    sim.tick();
    const m = sim.ai.movements.at(-1);
    if (m?.t === t && m.v.kind >= 6) released.push([m.v.kind, m.d]);
    if (t < 17) assert.equal(sim.ai.nodes[0].q[3].length, 1);
  }
  assert.deepEqual(released, [
    [7, 0],
    [8, 2],
    [6, 0],
    [6, 3],
  ]);
});

test("a pending emergency takes priority over an overdue walk but the request is preserved", () => {
  const sim = quiet(batch(20, 1));
  sim.add({ type: "walk", j: 0, slow: true });
  for (let i = 0; i < 52; i++) {
    sim.add({ type: "ems", j: 0, kind: 8, d: 1 });
    sim.tick();
    assert.notEqual(sim.ai.nodes[0].phase, "walk");
  }
  assert.equal(sim.ai.nodes[0].walk.length, 1);
  sim.run(140);
  assert.equal(sim.ai.walkServed, 1);
  assert.equal(sim.ai.emergencies.size, 0);
});
test("invalid turns and malformed officer controls are rejected", () => {
  const sim = quiet([]);
  assert.throws(() => sim.add({ ...car(0, 0, 0), turn: "uturn" }));
  assert.throws(() => sim.add({ type: "ems", j: 0, d: 0, kind: 6, turn: "bad" }));
  assert.throws(() => sim.add(officer([true, false])));
  assert.throws(() => sim.add(officer([true, 1, false, true])));
  assert.throws(() => sim.add(officer([false, false, false, false], 0)));
});

test("each approach shows the route to the correct exit while a vehicle departs", () => {
  for (const d of [0, 1, 2, 3]) {
    for (const [i, turn] of turns.entries()) {
      const sim = quiet([{ ...car(0, 0, d), turn }]).run(1);
      assert.deepEqual(sim.ai.currentMovement(), { d, turn, exit: (d + 1 + i) % 4 });
      sim.run(2);
      assert.equal(sim.ai.currentMovement(), null);
    }
  }
});

test("a late camera classification upgrades a queue entry without adding a vehicle", () => {
  const sim = new Simulation({ external: true });
  for (const d of [0, 1, 1]) sim.add({ type: "arrival", d, j: 0, kind: 0 });
  sim.add({ type: "ems", upgrade: 3, j: 0, d: 1, kind: 7 });
  assert.equal(sim.ai.entries, 3);
  assert.equal(sim.fixed.entries, 3);
  assert.deepEqual(
    sim.ai.nodes[0].q[1].map((v) => v.kind),
    [7, 0],
  );
  assert.deepEqual(
    sim.fixed.nodes[0].q[1].map((v) => v.kind),
    [0, 7],
  );
  assert.equal(sim.ai.emergencyState().d, 1);
  assert.equal(sim.ai.people, sim.fixed.people);
  assert.equal(sim.ai.people, 7);
  assert.equal(sim.ai.queuedPeople, 7);
  const replay = new Simulation(sim.config());
  assert.deepEqual(sim.run(100).snapshot(), replay.run(100).snapshot());
  assert.equal(sim.ai.queuedPeople, 0);
  assert.equal(sim.ai.entries, 3);
  assert.equal(sim.ai.emsTimes.length, 1);
});
test("a camera upgrade cannot reinsert a vehicle that already departed", () => {
  const sim = new Simulation({ external: true });
  sim.add({ type: "arrival", d: 0, j: 0, kind: 0 });
  sim.run(30);
  sim.add({ type: "ems", upgrade: 1, j: 0, d: 0, kind: 8 });
  assert.equal(sim.ai.entries, 1);
  assert.equal(sim.ai.emergencyState(), null);
  assert.throws(() => sim.add({ type: "ems", upgrade: -1, d: 0, j: 0, kind: 8 }));
});

test("A road is cleared before the signal moves on, so its last car is not left behind", () => {
  const sim = new Simulation({ external: true });
  const add = (d, n) => {
    for (let i = 0; i < n; i++) sim.add({ type: "arrival", j: 0, d, kind: 0 });
  };
  add(0, 1);
  const greens = [];
  const node = sim.ai.nodes[0];
  for (let t = 0; t < 60; t++) {
    if (t === 2) [10, 5, 7].forEach((n, i) => add(i + 1, n));
    sim.tick();
    if (node.phase === "green" && greens.at(-1) !== node.direction) greens.push(node.direction);
  }
  assert.deepEqual(greens, [0, 1, 3, 2]);
  assert.equal(node.q.flat().length, 0);
});

test("the maximum queue covers vehicles that arrive at the end of a step", () => {
  const sim = quiet(Array.from({ length: 10 }, () => car(5, 0, 1))).run(5);
  for (const net of sim.networks) {
    assert.equal(net.metrics().queued, 10);
    assert.equal(net.metrics().peak, 10);
    assert.deepEqual(net.peakAt, { j: 0, d: 1, t: 5 });
  }
});

test("the maximum queue is never below a displayed queue", () => {
  const sim = new Simulation({ scenario: "festival", seed: 7 });
  sim.events.push(...[40, 90, 91].flatMap((t) => Array.from({ length: 15 }, () => car(t, 0, 2))));
  let seen = [0, 0];
  for (let i = 0; i < 200; i++) {
    sim.tick();
    seen = sim.networks.map((n, k) => Math.max(seen[k], ...n.nodes[0].q.map((q) => q.length)));
    assert.deepEqual(sim.networks.map((n) => n.metrics().peak), seen);
  }
});

test("throughput is completed vehicles per hour", () => {
  const sim = quiet(batch(5, 0));
  assert.equal(sim.ai.metrics().throughput, 0);
  sim.run(120);
  for (const net of sim.networks)
    assert.equal(net.metrics().throughput, (net.exits * 3600) / 120);
  assert.equal(sim.ai.exits, 5);
});
