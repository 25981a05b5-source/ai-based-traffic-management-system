/* Discrete-time, deterministic traffic simulator. One tick = one simulated second.
   Simulation outputs are advisory. There is no hardware or network driver. */
(function (root) {
  "use strict";
  const directions = ["North", "East", "South", "West"];
  const WALK = 4;
  const waitTarget = 90;
  const turns = ["left", "straight", "right"];
  const exitFor = (d, turn) => (d + 1 + turns.indexOf(turn)) % 4;
  const sites = ["Hanumanthawaka"];
  const sources = directions.map((_, d) => [0, d]);
  const presets = {
    morning: { name: "Morning rush", hour: 8, rates: [0.14, 0.32, 0.11, 0.45] },
    evening: { name: "Evening rush", hour: 17, rates: [0.13, 0.46, 0.15, 0.31] },
    school: { name: "School dismissal", hour: 15, rates: [0.43, 0.19, 0.38, 0.17], walk: 0.033 },
    weekend: { name: "Weekend", hour: 11, rates: [0.19, 0.26, 0.24, 0.22] },
    festival: { name: "Festival crowds", hour: 18, rates: [0.25, 0.39, 0.32, 0.47], walk: 0.05 },
    rain: { name: "Heavy rain", hour: 16, rates: [0.17, 0.32, 0.19, 0.28], rainDelay: 0.45 },
    night: { name: "Quiet night", hour: 23, rates: [0.035, 0.043, 0.02, 0.064], walk: 0.002 },
  };
  const defaults = { min: 8, max: 45, fixed: 30, bus: true };
  const amber = 3,
    allRed = 2;

  const kindNames = [
    "Car",
    "Motorbike",
    "Auto",
    "Bus",
    "Truck",
    "Bicycle",
    "Ambulance",
    "Fire engine",
    "Police",
  ];
  const riders = [2, 1, 3, 24, 1, 1, 2, 3, 2];
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const four = (fn) => Array.from({ length: 4 }, (_, i) => fn(i));
  const directionName = (d) => (d === WALK ? "Pedestrian crossing" : directions[d] || "None");
  // One authoritative signal per incoming lane, shared by rendering and discharge.
  function lightFor(n, d) {
    if (n.direction !== d) return "red";
    if (n.phase === "amber") return "amber";
    return n.phase === "green" && !n.closed[d] ? "green" : "red";
  }
  function random(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }
  function clock(scenario, t) {
    const sec = (presets[scenario].hour * 3600 + t) % 86400;
    return [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":");
  }
  function rate(scenario, i, t) {
    const x = (t % 86400) / 3600;
    const wave =
      scenario === "school"
        ? 0.42 + 1.3 * Math.exp(-((x - 0.22) ** 2) / 0.025)
        : 1 + 0.14 * Math.sin(x * 6 + i * 0.4) + 0.11 * Math.sin(x * 21 + i);
    return presets[scenario].rates[i] * wave * 0.3; // one shared discharge stream for four approaches
  }

  // Nonparametric time-of-day regression. Seven synthetic reference days,
  // triangular kernel over three neighbouring 5-minute bins. Live samples
  // update local rate estimates and correct for deviations from the profile.
  class Forecast {
    constructor(scenario) {
      this.scenario = scenario;
      const rng = random(18311);
      this.data = sources.map((_, i) =>
        Array.from({ length: 288 }, (_, k) => {
          let total = 0;
          for (let day = 0; day < 7; day++)
            total += Math.round(rate(scenario, i, 300 * k + 150) * 300 * (0.7 + 0.6 * rng()));
          return { total, n: 7 };
        }),
      );
      this.recent = sources.map(() => 0);
      this.block = sources.map(() => 0);
      this.history = [];
      this.errors = [null, null, null];
      this.update(0);
    }
    base(i, t) {
      const row = this.data[i],
        k = Math.floor(t / 300);
      return [-1, 0, 1].reduce((acc, b) => {
        const p = row[(k + b + 288) % 288];
        return acc + ((b === 0 ? 0.5 : 0.25) * p.total) / p.n / 300;
      }, 0);
    }
    predict(i, t, horizon) {
      const weight = Math.min(0.68, t / 100);
      const residual = this.recent[i] / (1 - Math.pow(0.98, Math.max(1, t))) - this.base(i, t);
      return Math.max(0, this.base(i, t + horizon) + weight * residual * Math.exp(-horizon / 850));
    }
    update(t) {
      this.short = sources.map((_, i) => this.predict(i, t, 10));
      this.next = [1, 2, 3].map((h) =>
        Math.round(300 * sum(sources.map((_, i) => this.predict(i, t, h * 300 - 150)))),
      );
      if (t % 300 === 0) this.history.push(this.next.slice());
    }
    tick(counts, t) {
      counts.forEach((value, i) => {
        this.recent[i] = 0.98 * this.recent[i] + 0.02 * value;
        this.block[i] += value;
      });
      if (t % 300 === 0) {
        this.errors = this.errors.map((_, i) => {
          const old = this.history[this.history.length - i - 1];
          return old ? { forecast: old[i], actual: sum(this.block) } : null;
        });
        this.block.forEach((total, i) => {
          const p = this.data[i][(t / 300 - 1) % 288];
          p.total += total;
          p.n++;
        });
        this.block.fill(0);
      }
      if (t % 5 === 0) this.update(t);
    }
  }

  function junction() {
    return {
      q: four(() => []),
      closed: four(() => false),
      nextRelease: four(() => 0),
      walk: [],
      crossing: [],
      manual: null,
      recover: 0,
      phase: "red",
      direction: null,
      age: 0,
      reason: "Waiting for the first signal decision.",
      duration: 0,
      prev: 3,
      forced: null,
      largest: 0, // longest-queue greens since the last early turn for the first arrival
      pick: null,
      check: null,
    };
  }
  class Network {
    constructor(fixed, options, scenario) {
      this.fixed = fixed;
      this.options = options;
      this.scenario = scenario;
      this.nodes = [junction()];
      this.t = 0;
      this.entries = 0;
      this.exits = 0;
      this.movements = [];
      this.wait = 0;
      this.peak = 0;
      this.peakAt = null;
      this.longest = 0;
      this.people = 0;
      this.personWait = 0;
      this.walkWait = 0;
      this.walkCount = 0;
      this.walkServed = 0;
      this.emsTimes = [];
      this.journey = 0;
      this.stops = 0;
      this.traces = [];
      this.log = [];
      this.maxWalk = 0;
      this.queuedPeople = 0;
      this.emergencies = new Map();
      this.roadFull = null; // set for connected junctions: is this vehicle's exit road full?
    }
    held(d) {
      const first = this.nodes[0].q[d][0];
      return Boolean(first && this.roadFull?.(d, first));
    }
    record(j, msg) {
      this.log.unshift({ t: this.t, j, msg });
      if (this.log.length > 300) this.log.pop();
    }
    enqueue(j, d, v) {
      const q = this.nodes[j].q[d];
      const entry = { ...v, arrived: this.t };
      // In adaptive mode ordinary traffic yields a passage beside the queue.
      // Preserve arrival order among responders and among ordinary vehicles.
      if (v.kind >= 6 && !this.fixed) {
        let i = 0;
        while (i < q.length && q[i].kind >= 6) i++;
        q.splice(i, 0, entry);
      } else q.push(entry);
      this.queuedPeople += riders[v.kind];
      this.stops++;
    }
    enter(j, d, v) {
      this.enqueue(j, d, v);
      if (v.kind >= 6) this.emergencies.set(v.id, { j, d, v });
      this.entries++;
      this.people += riders[v.kind];
    }
    event(e) {
      const n = this.nodes[e.j];
      if (e.type === "volume") return this.record(null, "Arrival volume set to " + e.value + "%.");
      if (e.type === "inflow")
        return this.record(null, "Approach volumes changed · " + e.values.join(" / ") + "%.");
      if (e.type === "lane") {
        n.closed[e.d] = e.closed;
        if (e.closed && n.manual?.next === e.d) n.manual.next = null;
        this.record(e.j, directions[e.d] + " lane " + (e.closed ? "closed" : "reopened"));
        if (e.closed && n.phase === "green" && n.direction === e.d) {
          n.phase = "amber";
          n.age = -1;
          n.reason = directions[e.d] + " lane closed · clearing the junction.";
        }
      }
      if (e.type === "walk") {
        n.walk.push({ at: this.t, slow: e.slow });
        this.walkCount++;
        this.record(e.j, e.slow ? "Extended crossing requested" : "Crossing requested");
      }
      if (e.type === "officer" && !this.fixed) {
        n.manual = {
          allowed: e.allowed.slice(),
          next: n.phase === "green" && n.direction === e.next ? null : (e.next ?? null),
        };
        const names = directions.filter((_, i) => e.allowed[i]);
        this.record(
          e.j,
          "Officer · " +
            (names.length ? "allow " + names.join(", ") : "stop all lanes") +
            (n.manual.next !== null ? " · next " + directions[n.manual.next] : ""),
        );
        if (n.phase === "green" && !e.allowed[n.direction] && this.priority()?.d !== n.direction) {
          n.phase = "amber";
          n.age = -1;
          n.reason = "Officer stopped " + directions[n.direction] + " · clearing the junction.";
        }
      }
      if (e.type === "manual" && !this.fixed) {
        n.manual =
          e.direction === null ? null : { allowed: four(() => true), next: null, legacy: e.direction };
        if (e.direction === null) n.recover = this.t + 35;
        this.record(
          e.j,
          e.direction === null
            ? "Officer returned control to AI"
            : "Officer requested " + directions[e.direction],
        );
      }
      if (e.type === "ems") {
        const j = e.j;
        // A camera may recognize a responder after a vehicle joined the queue.
        // Upgrade it in place so it does not appear a second time.
        if (e.upgrade !== undefined) {
          const q = n.q[e.d];
          const index = q.findIndex((v) => v.id === e.upgrade && v.kind < 6);
          if (index < 0) return;
          const [v] = q.splice(index, 1);
          this.people += riders[e.kind] - riders[v.kind];
          this.queuedPeople += riders[e.kind] - riders[v.kind];
          v.kind = e.kind;
          if (this.fixed) q.splice(index, 0, v);
          else q.splice(q.filter((item) => item.kind >= 6).length, 0, v);
          this.emergencies.set(v.id, { j, d: e.d, v });
        } else {
          this.enter(j, e.d, { id: e.id, start: this.t, kind: e.kind, turn: e.turn ?? "straight" });
        }
        this.record(j, kindNames[e.kind] + " joined from " + directions[e.d]);
      }
    }

    priority() {
      for (const request of this.emergencies.values()) {
        const n = this.nodes[request.j];
        if (!n.closed[request.d]) return request;
      }
      return null;
    }
    // A pending emergency reserves its approach at the very next decision.
    // Keep the route visible while the responder travels through the crossing.
    emergencyState() {
      if (this.fixed) return null;
      const pending = this.priority();
      if (pending) return { ...pending, state: "requested" };
      const recent = this.movements.findLast((m) => m.v.kind >= 6 && this.t - m.t <= 4);
      if (recent) return { ...recent, state: "crossing" };
      return null;
    }
    currentMovement() {
      const last = this.movements.at(-1);
      const n = this.nodes[0];
      if (!last || this.t - last.t > 2 || lightFor(n, last.d) !== "green") return null;
      return { d: last.d, turn: last.v.turn, exit: exitFor(last.d, last.v.turn) };
    }
    waitStatus() {
      if (this.fixed) return "fixed";
      const n = this.nodes[0];
      if (n.manual) return "officer";
      if (!this.entries) return "normal";
      const budget = waitTarget * this.entries - this.wait;
      if (budget < 0) return "over";
      // Look ahead one rotation of nonempty lanes. For a new run with few
      // arrivals, grow the horizon gradually so the first car cannot trigger it.
      const phase = this.options.max + amber + allRed;
      const rotation = phase * n.q.filter((q) => q.length).length;
      const horizon = Math.min(rotation, Math.max(phase, this.t));
      return sum(n.q.map((q) => q.length)) * horizon >= budget ? "protect" : "normal";
    }
    // Estimated average wait of everyone so far if the roads go in this order.
    estimate(n, order) {
      let start = n.phase === "red" ? 0 : amber + allRed,
        total = this.wait;
      for (const d of order) {
        n.q[d].forEach((_, i) => (total += start + i * 1.2));
        start += Math.max(this.options.min, n.q[d].length * 1.2) + amber + allRed;
      }
      return total / this.entries;
    }
    // Optional rule: after the two longest queues, let the earliest arrival go next
    // if the estimated average wait stays within the target.
    firstArrival(n, ranked) {
      const { target } = this.options;
      const others = ranked.filter((item) => item.d !== n.prev && item.count);
      if (!target || n.largest < 2 || others.length < 2) return null;
      const first = others.reduce((a, b) => {
        const x = n.q[a.d][0],
          y = n.q[b.d][0];
        return y.arrived < x.arrived || (y.arrived === x.arrived && y.id < x.id) ? b : a;
      });
      const average = this.estimate(n, [first, ...others.filter((item) => item !== first)].map((item) => item.d));
      return { item: first, average, ok: average <= target };
    }
    decide(j, model) {
      const n = this.nodes[j],
        current = n.direction,
        green = n.phase === "green";
      const walkAge = n.walk.length ? this.t - n.walk[0].at : 0;
      const walk = { direction: WALK, why: "Protected crossing · all vehicles stopped." };
      const open = four((i) => (n.prev + 1 + i) % 4).filter((d) => !n.closed[d]);
      if (!open.length)
        return n.walk.length ? walk : { direction: null, why: "All lanes closed · waiting to reopen." };
      if (this.fixed) {
        if (!green && n.walk.length && current !== WALK && (n.prev % 2 === 1 || walkAge >= 65)) return walk;
        return {
          direction: green ? current : open[0],
          why: "Fixed rotation · " + this.options.fixed + " s per lane.",
        };
      }
      // Under sustained demand, group requests into protected crossings.
      // Keep short waits in light traffic and the existing crossing duration.
      const busy = !n.manual && sum(n.q.map((q) => q.length)) >= 12;
      const walkLimit = busy ? 60 : 44;
      const priority = this.priority();
      if (priority) {
        const { v, d } = priority;
        return { direction: d, why: kindNames[v.kind] + " priority · " + directions[d] + " lane." };
      }
      if (walkAge >= walkLimit + 6) return walk;
      if (n.manual) {
        const { allowed, next, legacy } = n.manual;
        const lanes = open.filter((d) => allowed[d]);
        if (!lanes.length) return n.walk.length ? walk : { direction: null, why: "Officer holding traffic." };
        let d;
        if (lanes.includes(legacy)) d = legacy;
        else if (lanes.includes(next)) d = next;
        else if (green && lanes.includes(current) && n.q[current].length) d = current;
        else d = lanes.find((i) => n.q[i].length) ?? (green && lanes.includes(current) ? current : lanes[0]);
        if (n.walk.length && !lanes.some((i) => n.q[i].length)) return walk;
        return { direction: d, why: "Officer control · " + directions[d] + " lane." };
      }
      const status = this.waitStatus();
      const protect = status === "protect" || status === "over";
      // Vehicles about to arrive from a connected junction. Always 0 for a single junction.
      const near = (d) => model.near?.[d] ?? 0;
      const waiting = open
        .filter((d) => (n.q[d].length || near(d) >= 4) && !this.held(d))
        .map((d) => {
          const q = n.q[d],
            old = q.length ? this.t - q[0].arrived : 0;
          const expected = model.short[d] * 7;
          const buses = this.options.bus ? q.slice(0, 8).filter((v) => v.kind === 3).length : 0;
          const score =
            q.length +
            near(d) * 1.5 +
            old * (n.recover > this.t || protect ? 0.42 : 0.17) +
            expected * 0.8 +
            buses * 1.8;
          return { d, count: q.length, near: near(d), old, expected, score };
        });
      if (
        n.walk.length &&
        (!waiting.length ||
          walkAge >= walkLimit ||
          (!green && current !== WALK && walkAge >= (busy ? walkLimit - 14 : 16)))
      )
        return walk;
      if (!waiting.length && open.some((d) => this.held(d)))
        return { direction: green ? current : open[0], why: "Road ahead is full · holding traffic." };
      if (!waiting.length)
        return { direction: green ? current : open[0], why: "No open queues · monitoring arrivals." };
      // Compete one approach at a time. Serve overdue lanes before repeating
      // the last lane and use demand and forecast to break other ties.
      const ranked = waiting.sort((a, b) =>
        this.t === 0
          ? b.count - a.count
          : a.old >= waitTarget - 35 || b.old >= waitTarget - 35
            ? b.old - a.old
            : b.score - a.score,
      );
      let best = ranked[0],
        check = null;
      if (!green || !n.q[current].length) check = this.firstArrival(n, ranked);
      if (check?.ok) best = check.item;
      if (green) {
        const active = waiting.find((item) => item.d === current);
        const other = ranked.find((item) => item.d !== current);
        if (active && other) {
          const hold = Math.min(
            this.options.max,
            Math.max(
              this.options.min,
              8 + Math.min(16, active.count + active.near) + Math.round(2 * active.expected - other.expected),
            ),
          );
          // Clear useful batches under load to reduce time lost to amber and all-red.
          // A second queue near the deadline gets the next turn.
          const nearDeadline = other.old + amber + allRed + this.options.min >= waitTarget;
          const batch = protect ? this.options.max : hold;
          const keep = n.age < batch || (!nearDeadline && other.score < active.score + 3);
          // Let the last one or two vehicles through instead of making them wait a full rotation.
          const tail = active.count <= 2 && !nearDeadline;
          best = tail || (keep && (protect || !nearDeadline || n.age < (busy ? 25 : 12))) ? active : other;
        }
      } else if (this.t > 0 && ranked.length > 1 && best.d === n.prev) best = ranked[1];
      if (check) n.check = { average: check.average, ok: check.ok, d: check.item.d };
      if (check?.ok)
        return {
          direction: best.d,
          pick: "first",
          why:
            "Average wait about " + Math.round(check.average) + " s, within " + this.options.target +
            " s · first to arrive goes next.",
        };
      const why =
        (n.recover > this.t ? "Recovery · " : protect ? "Wait target · " : "") +
        best.count +
        " queued at decision · oldest " +
        best.old +
        " s" +
        (best.near ? " · " + best.near + " arriving from the next junction" : "") +
        ".";
      return { direction: best.d, why };
    }
    open(j, plan) {
      const n = this.nodes[j];
      n.age = 0;
      n.direction = plan.direction;
      n.forced = null;
      if (plan.direction === null) {
        n.phase = "red";
        n.reason = plan.why;
        return;
      }
      if (plan.direction === WALK) {
        n.phase = "walk";
        n.crossing = n.walk.splice(0);
        n.duration = n.crossing.some((w) => w.slow) ? 18 : 12;
        this.walkServed += n.crossing.length;
        n.reason = "All traffic stopped · " + n.duration + " s protected crossing.";
        this.record(j, n.reason);
      } else {
        n.phase = "green";
        n.prev = n.direction;
        n.pick = plan.pick ?? null;
        n.largest = n.pick === "first" ? 0 : n.largest + 1;
        if (n.manual?.next === n.direction) n.manual.next = null;
        n.reason = plan.why;
        this.record(j, directionName(n.direction) + " green · " + plan.why);
      }
    }
    signals(j, model) {
      const n = this.nodes[j];
      if (this.t === 0) {
        this.open(j, this.decide(j, model));
        return;
      }
      n.age++;
      if (n.phase === "walk") {
        if (n.age >= n.duration) {
          n.crossing = [];
          n.phase = "red";
          n.age = 0;
          n.reason = "Crossing complete · clearing the junction.";
        }
      } else if (n.phase === "amber") {
        if (n.age >= amber) {
          n.phase = "red";
          n.age = 0;
        }
      } else if (n.phase === "red") {
        if (n.age >= allRed) {
          const plan = this.decide(j, model);
          this.open(j, plan);
        }
      } else {
        const plan = this.decide(j, model);
        const max = n.age >= (this.fixed ? this.options.fixed : this.options.max);
        const preempt = !this.fixed && plan.direction !== n.direction && Boolean(this.priority());
        const held = n.manual && !n.manual.allowed[n.direction] && !this.priority();
        // With the average-wait rule, a road that has cleared doesn't hold green for the full minimum.
        const cleared = this.options.target && !n.q[n.direction]?.length;
        const min = cleared ? Math.min(5, this.options.min) : this.options.min;
        if (preempt || held || max || (n.age >= min && plan.direction !== n.direction)) {
          n.phase = "amber";
          n.age = 0;
          n.forced = preempt ? "emergency" : held ? "hold" : max ? "max" : "switch";
          n.reason = max ? "Green time limit reached · clearing traffic." : plan.why;
        } else {
          n.reason = plan.direction !== n.direction ? "Minimum green active · " + plan.why : plan.why;
        }
      }
    }
    discharge(j, d) {
      const n = this.nodes[j],
        q = n.q[d];
      if (lightFor(n, d) !== "green" || !q.length || n.nextRelease[d] > this.t) return;
      if (!this.fixed) {
        const first = this.priority();
        if (first && first.v.id !== q[0].id) return;
        if (!first && n.manual && !n.manual.allowed[d]) return;
      }
      if (this.held(d)) return;
      const v = q.shift();
      this.queuedPeople -= riders[v.kind];
      if (v.arrived === this.t) this.stops--;
      // Fractional headways carry over only in a continuous queue. Both
      // strategies share this service model and release at most one per tick.
      const large = [3, 4, 7].includes(v.kind);
      const gap =
        (large ? 2 : [1, 2, 5].includes(v.kind) ? 1 : 1.2) + (presets[this.scenario].rainDelay || 0);
      const due = n.nextRelease[d];
      n.nextRelease[d] = (Math.ceil(due) === this.t ? due : this.t) + gap;
      this.movements.push({ v, j, d, t: this.t });
      this.exits++;
      this.journey += this.t - v.start;
      if (v.kind >= 6) {
        this.emergencies.delete(v.id);
        this.emsTimes.push(this.t - v.start);
        this.record(j, kindNames[v.kind] + " cleared in " + (this.t - v.start) + " s.");
        n.recover = this.t + 35;
      }
    }
    step(model) {
      this.movements = this.movements.filter((m) => this.t - m.t < 9);
      this.signals(0, model);
      this.nodes.forEach((n, j) => {
        n.q.forEach((q, d) => {
          this.discharge(j, d);
          this.wait += q.length;
          if (q.length) {
            const oldest = q[0].kind >= 6 ? q.find((v) => v.kind < 6) : q[0];
            this.longest = Math.max(
              this.longest,
              this.t + 1 - Math.min(q[0].arrived, oldest?.arrived ?? this.t),
            );
          }
        });
        this.walkWait += n.walk.length;
        if (n.walk.length) this.maxWalk = Math.max(this.maxWalk, this.t + 1 - n.walk[0].at);
      });
      this.personWait += this.queuedPeople;
      this.t++;
      if (this.t % 3 === 0) {
        this.traces.push(this.metrics());
        if (this.traces.length > 240) this.traces.shift();
      }
    }
    // Called after each step and its scheduled inputs, so the maximum always
    // covers the queues that the page and snapshots show.
    measureQueues() {
      this.nodes.forEach((n, j) =>
        n.q.forEach((q, d) => {
          if (q.length > this.peak) {
            this.peak = q.length;
            this.peakAt = { j, d, t: this.t };
          }
        }),
      );
    }
    metrics() {
      const queued = sum(this.nodes.map((n) => sum(n.q.map((q) => q.length))));
      return {
        wait: this.wait / (this.entries || 1),
        waitStatus: this.waitStatus(),
        exits: this.exits,
        throughput: this.t ? (this.exits * 3600) / this.t : 0,
        peak: this.peak,
        queued,
        person: this.personWait / (this.people || 1),
        ped: this.walkWait / (this.walkCount || 1),
        journey: this.journey / (this.exits || 1),
        longest: this.longest,
        walkMax: this.maxWalk,
        stops: this.stops,
        unfinished: this.entries - this.exits,
        idle: this.wait,
        ems: this.emsTimes.length ? sum(this.emsTimes) / this.emsTimes.length : null,
      };
    }
  }

  function validateEvent(e) {
    if (!e || !Number.isInteger(e.t) || e.t < 0 || e.t > 86400) throw Error("Invalid event time");
    const side = e.j === 0,
      dir = [0, 1, 2, 3].includes(e.d);
    const route = e.turn === undefined || turns.includes(e.turn);
    const valid = {
      volume: Number.isInteger(e.value) && e.value >= 0 && e.value <= 200,
      inflow:
        Array.isArray(e.values) &&
        e.values.length === 4 &&
        e.values.every((v) => Number.isInteger(v) && v >= 0 && v <= 300),
      walk: side && typeof e.slow === "boolean",
      officer:
        side &&
        Array.isArray(e.allowed) &&
        e.allowed.length === 4 &&
        e.allowed.every((v) => typeof v === "boolean") &&
        (e.next == null || ([0, 1, 2, 3].includes(e.next) && e.allowed[e.next])),
      manual: side && [null, 0, 1, 2, 3].includes(e.direction),
      lane: side && dir && typeof e.closed === "boolean",
      ems:
        side &&
        dir &&
        route &&
        [6, 7, 8].includes(e.kind) &&
        (e.upgrade === undefined || (Number.isSafeInteger(e.upgrade) && e.upgrade > 0)),
      arrival: side && dir && route && Number.isInteger(e.kind) && e.kind >= 0 && e.kind <= 5,
    };
    if (typeof e.type !== "string" || valid[e.type] !== true) throw Error("Invalid traffic event");
  }
  class Simulation {
    constructor({
      scenario = "morning",
      seed = 413,
      options = defaults,
      events = [],
      external = false,
    } = {}) {
      if (
        typeof scenario !== "string" ||
        !Object.hasOwn(presets, scenario) ||
        !Number.isInteger(seed) ||
        typeof external !== "boolean"
      )
        throw Error("Invalid scenario");
      const { min, max, fixed, bus, target } = options;
      if (
        ![min, max, fixed].every(Number.isInteger) ||
        min < 5 ||
        min > 30 ||
        max < min ||
        max > 90 ||
        fixed < min ||
        fixed > max ||
        typeof bus !== "boolean" ||
        (target !== undefined && (!Number.isInteger(target) || target < 10 || target > 300))
      )
        throw Error("Use 5–30 s minimum and a fixed green between the minimum and maximum (up to 90 s).");
      if (!Array.isArray(events) || events.length > 100000) throw Error("Invalid event list");
      events.forEach(validateEvent);
      this.seed = seed;
      this.scenario = scenario;
      this.options = { min, max, fixed, bus, ...(target && { target }) };
      this.external = external;
      this.events = events.slice().sort((a, b) => a.t - b.t);
      this.index = 0;
      this.rng = random(seed);
      this.routes = random(seed ^ 0x750ac321);
      this.volume = 100;
      this.t = 0;
      this.id = 0;
      this.ai = new Network(false, this.options, scenario);
      this.fixed = new Network(true, this.options, scenario);
      this.networks = [this.ai, this.fixed];
      this.model = new Forecast(scenario);
      this.counts = sources.map(() => 0);
      this.inflow = sources.map(() => 100);
      this.due();
    }
    config() {
      return {
        scenario: this.scenario,
        seed: this.seed,
        options: this.options,
        events: this.events,
        external: this.external,
      };
    }
    add(change) {
      const e = { ...change, t: this.t };
      validateEvent(e);
      this.events.splice(this.index, 0, e);
      this.due();
    }
    due() {
      while (this.events[this.index]?.t === this.t) {
        const e = this.events[this.index++];
        if (e.type === "inflow") {
          this.inflow = e.values.slice();
          this.networks.forEach((n) => n.event(e));
        } else if (e.type === "volume") {
          this.volume = e.value;
          this.networks.forEach((n) => n.event(e));
        } else if (e.type === "arrival") this.arrive(e.j, e.d, e.kind, e.turn);
        else {
          const event = e.type === "ems" ? { ...e, id: ++this.id } : e;
          this.networks.forEach((n) => n.event(event));
        }
      }
      this.networks.forEach((n) => n.measureQueues());
    }
    arrive(j, d, kind, turn) {
      const r = this.routes();
      const v = {
        kind,
        start: this.t,
        id: ++this.id,
        turn: turn ?? (r < 0.3 ? "left" : r < 0.7 ? "straight" : "right"),
      };
      this.counts[sources.findIndex(([a, b]) => a === j && b === d)]++;
      this.networks.forEach((n) => n.enter(j, d, v));
    }
    tick() {
      if (this.t >= 86400) return;
      if (!this.external) {
        sources.forEach(([j, d], i) => {
          let p = (rate(this.scenario, i, this.t) * this.volume * this.inflow[i]) / 10000;
          while (p > 0) {
            if (this.rng() < p) {
              const k = this.rng();
              this.arrive(j, d, k < 0.44 ? 0 : k < 0.73 ? 1 : k < 0.87 ? 2 : k < 0.93 ? 3 : k < 0.98 ? 4 : 5);
            }
            p--;
          }
        });
        for (let j = 0; j < sites.length; j++) {
          if (this.rng() < ((presets[this.scenario].walk ?? 0.011) * this.volume) / 100)
            this.networks.forEach((n) => n.event({ type: "walk", j, slow: false }));
        }
      }
      this.model.tick(this.counts, this.t + 1);
      this.counts.fill(0);
      this.networks.forEach((n) => n.step(this.model));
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
        signals: this.ai.nodes.map((n, j) => ({
          junction: sites[j],
          phase: n.phase,
          lights: four((d) => lightFor(n, d)),
          direction: directionName(n.direction),
          elapsed: Math.max(0, n.age),
          queues: n.q.map((q) => q.length),
          emergency: this.ai.emergencyState(),
          reason: n.reason,
          manual:
            n.manual?.legacy ?? (n.manual && { allowed: n.manual.allowed.slice(), next: n.manual.next }),
        })),
        adaptive: this.ai.metrics(),
        fixed: this.fixed.metrics(),
      };
    }
  }
  const api = {
    Simulation,
    Network,
    Forecast,
    random,
    rate,
    validateEvent,
    defaults,
    presets,
    sources,
    directions,
    lightFor,
    turns,
    exitFor,
    waitTarget,
    sites,
    kindNames,
    directionName,
    clock,
    amber,
    allRed,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Traffic = api;
})(globalThis);
