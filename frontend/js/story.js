/* The four-road example that opens the simulator: 1, 10, 5 and 7 cars.
   Captions come from a real run of the same events. Nothing here controls the signal. */
(function (root) {
  "use strict";
  const { Simulation, defaults, directions, lightFor } =
    typeof module !== "undefined" && module.exports ? require("./engine") : root.Traffic;
  const cars = [1, 10, 5, 7];
  const total = cars.reduce((a, b) => a + b, 0);
  const target = 60; // seconds of average wait per person
  const goal = "1 minute";
  const name = "Four roads: 1, 10, 5 and 7 cars";
  // Roads 1 and 2 are waiting at the start, and Road 1's car joined first.
  // Roads 3 and 4 then fill slowly, one car at a time.
  const arrival = (d, i) => [0, 0, 3 + 4 * i, 2 + 2 * i][d];
  const events = cars
    .flatMap((count, d) =>
      Array.from({ length: count }, (_, i) => ({
        t: arrival(d, i),
        type: "arrival",
        j: 0,
        d,
        kind: 0,
        turn: "straight",
      })),
    )
    .sort((a, b) => a.t - b.t);
  const here = (d, t) => events.filter((e) => e.d === d && e.t <= t).length;
  function create(options = defaults) {
    const sim = new Simulation({ events, external: true, options: { ...options, target } });
    sim.networks.forEach((net) => (net.approach = 5)); // drawing only: seconds to roll up to the queue
    return sim;
  }
  const road = (d) => "Road " + (d + 1) + " (" + directions[d] + ")";
  const plural = (n) => n + (n === 1 ? " car" : " cars");
  const place = (d) =>
    ["It has the longest queue. ", "It has the second longest queue. "][
      cars.filter((count) => count > cars[d]).length
    ] ?? "";
  const known = JSON.stringify(events);

  // Run both signals to the end once, to learn each green time and the final waits.
  function outcome(options) {
    const sim = create(options);
    const results = sim.networks.map(() => ({ greens: [null, null, null, null], done: null, wait: null }));
    while (results.some((r) => r.done === null) && sim.t < 900) {
      sim.tick();
      sim.networks.forEach((net, i) => {
        const r = results[i];
        if (r.done !== null) return;
        directions.forEach((_, d) => {
          if (lightFor(net.nodes[0], d) !== "green") return;
          const g = (r.greens[d] ??= { start: sim.t - 1, seconds: 0 });
          g.seconds = sim.t - g.start;
        });
        if (net.exits === total) Object.assign(r, { done: sim.t, wait: net.metrics().person });
      });
    }
    return { ai: results[0], fixed: results[1] };
  }

  const cache = new WeakMap();
  // Null once someone changes the traffic: the captions would no longer be true.
  function match(sim) {
    let saved = cache.get(sim);
    if (!saved || saved.count !== sim.events.length) {
      const same =
        sim.external && sim.options.target === target && sim.events.length === events.length && JSON.stringify(sim.events) === known;
      saved = { count: sim.events.length, result: same ? outcome(sim.options) : null };
      cache.set(sim, saved);
    }
    return saved.result;
  }

  function roads(sim, key = "ai") {
    const result = match(sim)[key],
      n = sim[key].nodes[0];
    return cars.map((count, d) => {
      const left = n.q[d].length,
        green = lightFor(n, d) === "green",
        come = here(d, sim.t),
        passed = come === count && !left;
      const state = passed ? "passed" : come < count ? "coming" : green ? "green" : "waiting";
      return {
        name: road(d),
        cars: count,
        state,
        light: lightFor(n, d),
        text: {
          passed: "Passed" + (green && sim.t < result.done ? "" : " · " + result.greens[d].seconds + " s green"),
          green: "Green · " + left + " left",
          coming: come ? "Arriving · " + come + " of " + count : "Arriving slowly",
          waiting: "Waiting",
        }[state],
      };
    });
  }

  function caption(sim, key = "ai") {
    const { ai, fixed } = match(sim),
      result = key === "ai" ? ai : fixed,
      net = sim[key],
      n = net.nodes[0],
      s = (x) => Math.round(x) + " s";
    if (sim.t >= result.done) {
      if (key === "fixed")
        return {
          title: "Fixed timing needed " + s(fixed.done) + " for all " + total + " cars",
          text: "Average wait per person: " + s(fixed.wait) + ". AI timing took " + s(ai.done) + ", with " + s(ai.wait) + ".",
        };
      return {
        title: "All " + total + " cars passed in " + s(ai.done),
        text:
          "Average wait per person: " + s(ai.wait) + (ai.wait <= target ? ", under" : ", over") +
          " the 1-minute target. Fixed timing takes " + s(fixed.done) + ", with " + s(fixed.wait) + ".",
      };
    }
    if (!sim.t)
      return {
        title: plural(cars[0]) + " waits on Road 1 and " + plural(cars[1]) + " on Road 2",
        text: "Road 1's car came first. Cars on Roads 3 and 4 will come slowly, one by one.",
      };
    const queue = n.q.map((q) => q.length);
    if (key === "fixed")
      return {
        title:
          n.phase === "green"
            ? road(n.direction) + " gets " + sim.options.fixed + " s for " + plural(cars[n.direction])
            : "The timer moves to the next road",
        text: "Fixed timing gives every road the same green, whatever is waiting.",
      };
    const average = n.check && Math.round(n.check.average);
    if (n.phase === "green") {
      const d = n.direction,
        others = queue.filter((_, i) => i !== d),
        seconds = s(ai.greens[d].seconds);
      const title = road(d) + " is green for its " + plural(cars[d]);
      if (n.pick === "first")
        return {
          title,
          text: "The average stays near " + average + " s. The light changes once the car has passed.",
        };
      if (events.at(-1).t > sim.t && d === 1)
        return {
          title,
          text: "Longest queue, so it goes first for " + seconds + ". Roads 3 and 4 fill slowly, one car at a time.",
        };
      if (others.every((q) => !q)) return { title, text: "It is the last queue. It needs " + seconds + " to clear." };
      return {
        title,
        text:
          place(d) + "It gets " + seconds + ", because green time follows the queue.",
      };
    }
    // The next green in this same run.
    const next = directions
      .map((_, d) => d)
      .filter((d) => queue[d] && ai.greens[d]?.start >= sim.t - 1)
      .sort((a, b) => ai.greens[a].start - ai.greens[b].start)[0];
    if (next === undefined) return { title: "Changing the signal", text: "Amber, then all red, for safety." };
    if (n.check?.ok && n.check.d === next && n.pick !== "first")
      return queue.filter(Boolean).length > 1
        ? {
            title: "Average check: about " + average + " s, under " + goal,
            text: "So " + road(next) + " can go next. Its " + (queue[next] === 1 ? "car" : "first car") + " came first.",
          }
        : { title: "Next is " + road(next) + " with " + plural(queue[next]), text: "It is the last queue." };
    return {
      title: "Next is " + road(next) + " with " + plural(cars[next]),
      text: place(next) + "Amber for 3 s, then all red for 2 s, for safety.",
    };
  }
  const api = { name, cars, total, target, events, create, match, roads, caption };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Story = api;
})(globalThis);
