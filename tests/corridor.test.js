const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Corridor, capacity, travel, linkSide } = require("../frontend/js/corridor");
const { lightFor, presets } = require("../frontend/js/engine");
const car = (t, j, d, turn, next, kind = 0) => ({ type: "arrival", t, j, d, kind, turn, next });
const quiet = (events, more) => new Corridor({ external: true, events, ...more });

test("a vehicle crosses junction A, the connecting road and junction B once", () => {
  const sim = quiet([car(0, 0, 3, "straight", "straight")]);
  sim.run(1);
  assert.equal(sim.ai.road[1].length, 1);
  sim.run(travel - 1);
  assert.equal(sim.ai.nets[1].entries, 0);
  sim.run(1);
  assert.equal(sim.ai.nets[1].entries, 1);
  sim.run(150);
  for (const pair of sim.pairs) {
    assert.equal(pair.entered, 1);
    assert.equal(pair.left, 1);
    assert.equal(pair.metrics().exits, 1);
  }
});

test("traffic also flows from B to A, and turning away skips the second junction", () => {
  const sim = quiet([car(0, 1, 1, "straight", "left"), car(0, 0, 3, "left", "straight")]).run(200);
  for (const pair of sim.pairs) {
    assert.equal(pair.nets[0].entries, 2);
    assert.equal(pair.nets[1].entries, 1);
    assert.equal(pair.left, 2);
  }
});

test("no vehicle is lost or counted twice, and arrivals match", () => {
  for (const scenario of Object.keys(presets)) {
    const sim = new Corridor({ scenario, seed: 5 });
    for (let i = 0; i < 900; i++) {
      sim.tick();
      assert.equal(sim.ai.entered, sim.fixed.entered);
      for (const pair of sim.pairs) {
        const m = pair.metrics();
        assert.equal(pair.entered, m.exits + m.queued + m.moving);
        for (const j of [0, 1]) {
          const n = pair.nets[j].nodes[0];
          assert.ok([0, 1, 2, 3].filter((d) => lightFor(n, d) === "green").length <= 1);
          assert.ok(pair.load(j) <= capacity, "the connecting road never overfills");
        }
      }
    }
  }
});

test("AI stops sending traffic into a full road and serves another lane", () => {
  const events = [{ t: 0, type: "lane", j: 1, d: linkSide[1], closed: true }];
  for (let i = 0; i < 40; i++) events.push(car(0, 0, 3, "straight", "straight"));
  for (let i = 0; i < 3; i++) events.push(car(110, 0, 0, "right", "left"));
  events.push({ t: 200, type: "lane", j: 1, d: linkSide[1], closed: false });
  const sim = quiet(events).run(110);
  assert.equal(sim.ai.load(1), capacity);
  sim.run(20);
  const north = sim.ai.nets[0].nodes[0].q[0].length;
  assert.equal(north, 0, "the lane with a clear exit is served");
  assert.equal(sim.ai.load(1), capacity);
  assert.ok(sim.ai.metrics().fullSeconds > 0);
  sim.run(400);
  assert.equal(sim.ai.left, 43);
});

test("an ambulance gets priority at both junctions", () => {
  const events = [{ t: 5, type: "ems", j: 0, d: 3, kind: 6, turn: "straight", next: "straight" }];
  for (let i = 0; i < 12; i++) events.push(car(0, 0, 0, "left", "left"), car(0, 1, 2, "left", "left"));
  const sim = quiet(events).run(150);
  assert.equal(sim.ai.nets[0].emsTimes.length, 1);
  assert.equal(sim.ai.nets[1].emsTimes.length, 1);
  assert.ok(sim.ai.metrics().ems <= sim.fixed.metrics().ems);
});

test("connected runs replay exactly and reject invalid input", () => {
  const a = new Corridor({ seed: 8 }).run(50);
  a.add({ type: "volume", value: 150 });
  a.run(100);
  const b = new Corridor(JSON.parse(JSON.stringify(a.config()))).run(150);
  assert.deepEqual(a.snapshot(), b.snapshot());
  assert.throws(() => quiet([car(0, 0, 1, "left", "left")]), /connecting road/);
  assert.throws(() => quiet([car(0, 2, 0, "left", "left")]), /junction/);
  assert.throws(() => quiet([car(0, 0, 0, "left", "up")]), /Invalid/);
  assert.throws(() => a.add({ type: "officer", j: 0, allowed: [true, true, true, true] }), /accept/);
});
