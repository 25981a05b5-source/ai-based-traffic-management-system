/* Two connected four-way junctions, A (west) and B (east), joined by one road.
   Each strategy runs its own pair of junctions. Outside arrivals are identical,
   but each strategy decides when vehicles reach the connecting road. */
(function (root) {
  "use strict";
  const T = typeof module !== "undefined" && module.exports ? require("./engine") : root.Traffic;
  const { Network, Forecast, presets, directions, exitFor, turns } = T;
  const names = ["Junction A", "Junction B"];
  const travel = 15; // seconds, about 200 m at 48 km/h
  const capacity = 25; // vehicles the connecting road can hold in each direction
  const linkSide = [1, 3]; // A's east side meets B's west side
  const lookAhead = 5; // seconds of approaching traffic each signal can see

  class Pair {
    constructor(fixed, options, scenario, coordinate) {
      this.fixed = fixed;
      this.coordinate = coordinate && !fixed;
      this.nets = names.map(() => new Network(fixed, options, scenario));
      this.road = [[], []]; // road[j] holds vehicles travelling towards junction j
      this.joined = [[], []]; // arrival times in the last minute
      this.t = 0;
      this.entered = 0;
      this.left = 0;
      this.journey = 0;
      this.fullSeconds = 0;
      this.nets.forEach((net, j) => {
        // Emergency vehicles may always pass. Other traffic must not block the junction.
        net.roadFull = (d, v) =>
          v.kind < 6 && exitFor(d, v.turn) === linkSide[j] && this.load(1 - j) >= capacity;
      });
    }
    // Vehicles on the road towards junction j, moving or queued at its signal.
    load(j) {
      return this.road[j].length + this.nets[j].nodes[0].q[linkSide[j]].length;
    }
    enter(j, d, v) {
      this.nets[j].enter(0, d, v);
      this.entered++;
    }
    arrivals() {
      this.road.forEach((road, j) => {
        while (road.length && road[0].at <= this.t) {
          const { v } = road.shift();
          this.nets[j].enter(0, linkSide[j], { ...v, start: this.t, turn: v.next, moved: true });
          this.joined[j].push(this.t);
        }
        this.joined[j] = this.joined[j].filter((t) => t > this.t - 60);
      });
    }
    view(j, model) {
      const side = linkSide[j],
        soon = this.road[j].filter((x) => x.at - this.t <= lookAhead).length;
      const short = model.short.slice();
      short[side] = this.joined[j].length / 60;
      const near = [0, 0, 0, 0];
      if (this.coordinate) near[side] = soon;
      return { short, near };
    }
    step(models) {
      const full = [0, 1].some((j) => this.load(j) >= capacity);
      if (full) this.fullSeconds++;
      this.nets.forEach((net, j) => net.step(this.view(j, models[j])));
      this.nets.forEach((net, j) => {
        for (const m of net.movements) {
          if (m.t !== this.t) continue;
          if (exitFor(m.d, m.v.turn) === linkSide[j]) this.road[1 - j].push({ v: m.v, at: this.t + travel });
          else {
            this.left++;
            this.journey += this.t - m.v.born;
          }
        }
      });
      this.t++;
    }
    measureQueues() {
      this.nets.forEach((net) => net.measureQueues());
    }
    metrics() {
      const sum = (fn) => this.nets.reduce((total, net) => total + fn(net), 0);
      const vehicles = this.entered || 1;
      const ems = this.nets.flatMap((net) => net.emsTimes);
      return {
        wait: sum((n) => n.wait) / vehicles,
        stops: sum((n) => n.stops) / vehicles,
        exits: this.left,
        throughput: this.t ? (this.left * 3600) / this.t : 0,
        peak: Math.max(...this.nets.map((n) => n.peak)),
        queued: sum((n) => n.metrics().queued),
        moving: this.road[0].length + this.road[1].length,
        journey: this.journey / (this.left || 1),
        fullSeconds: this.fullSeconds,
        ems: ems.length ? ems.reduce((a, b) => a + b) / ems.length : null,
      };
    }
  }

  function check(e) {
    if (!e || ![0, 1].includes(e.j ?? 0)) throw Error("Invalid junction");
    if (!["volume", "arrival", "walk", "lane", "ems"].includes(e.type))
      throw Error("Connected junctions accept volume, arrival, walk, lane and ems events");
    T.validateEvent({ ...e, j: 0 });
    if (e.upgrade !== undefined) throw Error("Invalid traffic event");
    if (["arrival", "ems"].includes(e.type) && e.d === linkSide[e.j])
      throw Error("Vehicles reach the connecting road through the other junction");
    if (e.next !== undefined && !turns.includes(e.next)) throw Error("Invalid traffic event");
  }

  class Corridor {
    constructor({
      scenario = "morning",
      seed = 413,
      options = T.defaults,
      events = [],
      external = false,
      coordinate = true,
    } = {}) {
      // The single-junction simulator checks the shared settings.
      const base = new T.Simulation({ scenario, seed, options, external });
      if (!Array.isArray(events) || events.length > 100000) throw Error("Invalid event list");
      events.forEach(check);
      Object.assign(this, { scenario, seed, options: base.options, external, coordinate });
      this.events = events.slice().sort((a, b) => a.t - b.t);
      this.index = 0;
      this.t = 0;
      this.id = 0;
      this.volume = 100;
      this.rng = T.random(seed);
      this.routes = T.random(seed ^ 0x750ac321);
      this.ai = new Pair(false, this.options, scenario, coordinate);
      this.fixed = new Pair(true, this.options, scenario, false);
      this.pairs = [this.ai, this.fixed];
      this.models = names.map(() => new Forecast(scenario));
      this.counts = names.map(() => [0, 0, 0, 0]);
      this.due();
    }
    config() {
      const { scenario, seed, options, events, external, coordinate } = this;
      return { junctions: 2, scenario, seed, options, events, external, coordinate };
    }
    add(change) {
      const e = { ...change, t: this.t };
      check(e);
      this.events.splice(this.index, 0, e);
      this.due();
    }
    due() {
      while (this.events[this.index]?.t === this.t) {
        const e = this.events[this.index++];
        if (e.type === "volume") this.volume = e.value;
        else if (e.type === "arrival" || e.type === "ems") this.arrive(e.j, e.d, e.kind, e.turn, e.next);
        else this.pairs.forEach((pair) => pair.nets[e.j].event({ ...e, j: 0 }));
      }
      this.pairs.forEach((pair) => pair.measureQueues());
    }
    arrive(j, d, kind, turn, next) {
      // Fix both turns on arrival so the two strategies route every vehicle alike.
      const pick = () => {
        const r = this.routes();
        return r < 0.3 ? "left" : r < 0.7 ? "straight" : "right";
      };
      const first = pick(),
        second = pick();
      const v = {
        kind,
        id: ++this.id,
        start: this.t,
        born: this.t,
        turn: turn ?? first,
        next: next ?? second,
      };
      this.counts[j][d]++;
      this.pairs.forEach((pair) => pair.enter(j, d, v));
    }
    tick() {
      if (this.t >= 86400) return;
      this.pairs.forEach((pair) => pair.arrivals());
      if (!this.external) {
        for (const j of [0, 1]) {
          for (let d = 0; d < 4; d++) {
            if (d === linkSide[j]) continue;
            if (this.rng() < (T.rate(this.scenario, d, this.t) * this.volume) / 100) {
              const k = this.rng();
              this.arrive(j, d, k < 0.44 ? 0 : k < 0.73 ? 1 : k < 0.87 ? 2 : k < 0.93 ? 3 : k < 0.98 ? 4 : 5);
            }
          }
          if (this.rng() < ((presets[this.scenario].walk ?? 0.011) * this.volume) / 100)
            this.pairs.forEach((pair) => pair.nets[j].event({ type: "walk", j: 0, slow: false }));
        }
      }
      this.models.forEach((model, j) => {
        model.tick(this.counts[j], this.t + 1);
        this.counts[j].fill(0);
      });
      this.pairs.forEach((pair) => pair.step(this.models));
      this.t++;
      this.due();
    }
    run(seconds) {
      for (let i = 0; i < seconds && this.t < 86400; i++) this.tick();
      return this;
    }
    snapshot() {
      return {
        simulationOnly: true,
        t: this.t,
        scenario: this.scenario,
        signals: this.ai.nets.map((net, j) => {
          const n = net.nodes[0];
          return {
            junction: names[j],
            phase: n.phase,
            lights: directions.map((_, d) => T.lightFor(n, d)),
            direction: T.directionName(n.direction),
            elapsed: Math.max(0, n.age),
            queues: n.q.map((q) => q.length),
            approaching: this.ai.road[j].length,
            reason: n.reason,
          };
        }),
        adaptive: this.ai.metrics(),
        fixed: this.fixed.metrics(),
      };
    }
  }
  const api = { Corridor, names, travel, capacity, lookAhead, linkSide };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Connected = api;
})(globalThis);
