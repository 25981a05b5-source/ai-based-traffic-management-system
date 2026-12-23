const test = require("node:test");
const assert = require("node:assert/strict");
const { Simulation, lightFor } = require("../frontend/js/engine");
const Story = require("../frontend/js/story");

function greens(sim) {
  const order = [];
  while (sim.ai.exits < Story.total && sim.t < 300) {
    sim.tick();
    const d = [0, 1, 2, 3].find((d) => lightFor(sim.ai.nodes[0], d) === "green");
    if (d !== undefined && order.at(-1) !== d) order.push(d);
  }
  return order;
}

test("North and East wait at the start, then South and West fill one car at a time", () => {
  const sim = Story.create();
  const queues = () => sim.ai.nodes[0].q.map((q) => q.length);
  assert.deepEqual(queues(), [1, 10, 0, 0]);
  let last = queues();
  while (sim.t < 16) {
    sim.tick();
    const now = queues();
    for (const d of [2, 3]) assert.ok(now[d] - last[d] <= 1 && now[d] >= last[d]);
    last = now;
  }
  assert.deepEqual(last, [1, 0, 4, 7]);
  assert.equal(Story.target, 60);
});

test("arriving cars roll up to the queue without passing each other", () => {
  const { vehicles } = require("../frontend/js/junction");
  const sim = Story.create();
  while (sim.t < 28) {
    sim.tick();
    for (const frac of [0, 0.5, 0.98]) {
      const seen = new Map();
      vehicles(sim.ai, frac, (v, p) => seen.set(v.id, p));
      for (const d of [2, 3]) {
        // South and West approach along z and x. Distance from the centre must grow along the queue.
        const away = sim.ai.nodes[0].q[d].map((v) => seen.get(v.id)).filter(Boolean).map((p) => Math.hypot(p.x, p.z));
        for (let i = 1; i < away.length; i++) assert.ok(away[i] - away[i - 1] > 2, sim.t + " " + d);
      }
    }
  }
});

test("the two longest queues go first, then the car that came first, then the last road", () => {
  const sim = Story.create();
  assert.deepEqual(greens(sim), [1, 3, 0, 2]);
  assert.ok(sim.ai.metrics().person < Story.target);
});

test("the first arrival waits its turn when the estimated average is over the target", () => {
  const sim = new Simulation({
    events: Story.events,
    external: true,
    options: { min: 8, max: 45, fixed: 30, bus: true, target: 10 },
  });
  assert.deepEqual(greens(sim), [1, 3, 2, 0]);
  assert.equal(sim.ai.nodes[0].check.ok, false);
});

test("the light changes soon after the single car, and amber and all red still run in full", () => {
  const sim = Story.create();
  const lights = [];
  while (sim.t < 45) {
    sim.tick();
    lights.push(lightFor(sim.ai.nodes[0], 0));
  }
  const count = (light) => lights.filter((x) => x === light).length;
  assert.equal(count("green"), 5);
  assert.equal(count("amber"), 3);
  const end = lights.lastIndexOf("amber");
  assert.equal(lights[end + 1], "red");
  assert.equal(sim.ai.nodes[0].direction, 2);
});

test("the target is optional and validated", () => {
  const options = { min: 8, max: 45, fixed: 30, bus: true };
  assert.equal("target" in new Simulation({ options }).config().options, false);
  for (const target of [0, 9, 1.5, "40", null, 301])
    assert.throws(() => new Simulation({ options: { ...options, target } }));
});

test("final captions report the measured results for both signals", () => {
  const sim = Story.create();
  const { ai, fixed } = Story.match(sim);
  sim.run(ai.done);
  assert.equal(sim.ai.exits, Story.total);
  assert.equal(sim.ai.metrics().person, ai.wait);
  assert.match(Story.caption(sim).title, new RegExp(ai.done + " s"));
  sim.run(fixed.done - ai.done);
  assert.equal(sim.fixed.metrics().person, fixed.wait);
  assert.match(Story.caption(sim, "fixed").title, new RegExp(fixed.done + " s"));
});

test("captions stop when the traffic changes, and survive a replay", () => {
  const sim = Story.create().run(10);
  assert.ok(Story.match(new Simulation(sim.config())));
  sim.add({ type: "ems", j: 0, d: 2, kind: 6 });
  assert.equal(Story.match(sim), null);
  assert.equal(Story.match(new Simulation()), null);
});

test("every moment of the example has a caption", () => {
  const sim = Story.create();
  while (sim.t <= 114) {
    for (const key of ["ai", "fixed"]) {
      const { title, text } = Story.caption(sim, key);
      assert.ok(title && text && !/undefined|NaN|null/.test(title + text));
      assert.equal(Story.roads(sim, key).length, 4);
    }
    sim.tick();
  }
});
