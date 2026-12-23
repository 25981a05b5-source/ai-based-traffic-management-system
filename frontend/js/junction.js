/* Illustrative Hanumanthawaka road geometry, in metres. Both renderers
   use these coordinates. +x is east, +z south, with left-hand traffic. */
(function (root) {
  "use strict";
  const Traffic = root.Traffic || require("./engine.js");
  const names = ["Vizag–Srikakulam Hwy", "Police Quarters Rd", "Vizag–Srikakulam Hwy", "Mudasarlova Rd"];
  const lengths = [4.2, 2, 2.7, 8.2, 6.55, 2, 4.96, 6.55, 4.2];
  const stop = 13.5,
    span = 200;
  const width = (d) => (d % 2 ? 6.45 : 8.25);
  const lane = (d, rescue = false) => (rescue ? (d % 2 ? 1.8 : 2.65) : d % 2 ? 4.65 : 6.05);
  // The west road bends northwest, the east entrance is staggered north.
  function center(d, s) {
    const k = Math.max(0, s - 14);
    if (d === 3) return [-s, 2.15 - 0.65 * (k - 10 * (1 - Math.exp(-k / 10)))];
    if (d === 1) return [s, -2.15 + 2.5 * (1 - Math.cos(k / 12))];
    if (d === 0) return [0.0028 * Math.max(0, s - 24) ** 2, -s];
    return [0.0022 * Math.max(0, s - 20) ** 2, s];
  }
  function point(d, s, offset = 0) {
    const [x, z] = center(d, s),
      [a, b] = center(d, s + 0.01);
    const yaw = Math.atan2(x - a, z - b);
    return { x: x + Math.cos(yaw) * offset, z: z - Math.sin(yaw) * offset, yaw };
  }
  // Distance-parameterised cubic from the stop line to the receiving road.
  // Tangents follow the actual approaches, including the offset side roads.
  const cache = new Map();
  function curve(d, turn, rescue = false) {
    const key = d + turn + rescue;
    if (cache.has(key)) return cache.get(key);
    const out = Traffic.exitFor(d, turn);
    const from = point(d, stop, lane(d, rescue)),
      to = point(out, stop, -lane(out));
    const a = turn === "straight" ? 10 : Math.abs(d % 2 ? to.x - from.x : to.z - from.z) * 0.56;
    const b = turn === "straight" ? 10 : Math.abs(out % 2 ? to.x - from.x : to.z - from.z) * 0.56;
    const c1 = { x: from.x + Math.sin(from.yaw) * a, z: from.z + Math.cos(from.yaw) * a };
    const c2 = { x: to.x + Math.sin(to.yaw) * b, z: to.z + Math.cos(to.yaw) * b };
    const path = [];
    let length = 0;
    for (let i = 0; i <= 64; i++) {
      const t = i / 64,
        u = 1 - t;
      const coord = (k) => u ** 3 * from[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t ** 3 * to[k];
      const tangent = (k) =>
        u * u * (c1[k] - from[k]) + 2 * u * t * (c2[k] - c1[k]) + t * t * (to[k] - c2[k]);
      const x = coord("x"),
        z = coord("z");
      if (i) length += Math.hypot(x - path[i - 1].x, z - path[i - 1].z);
      path.push({ x, z, yaw: Math.atan2(tangent("x"), tangent("z")), distance: length });
    }
    const result = { out, path, length };
    cache.set(key, result);
    return result;
  }
  function pose(d, turn, progress, rescue = false) {
    if (progress <= 0) return point(d, stop - progress, lane(d, rescue));
    const { path, length, out } = curve(d, turn, rescue);
    if (progress >= length) {
      const p = point(out, stop + (progress - length), -lane(out));
      p.yaw += Math.PI;
      return p;
    }
    let i = 1;
    while (path[i].distance < progress) i++;
    const a = path[i - 1],
      b = path[i],
      f = (progress - a.distance) / (b.distance - a.distance);
    const delta = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, yaw: a.yaw + delta * f };
  }
  function vehicles(net, frac, add) {
    const n = net.nodes[0];
    for (const [d, q] of n.q.entries()) {
      const leaving = net.movements.find((m) => m.d === d && m.t === net.t - 1);
      const base = n.closed[d] ? 1.3 : 0;
      const gap = [base, base];
      if (leaving)
        gap[Number(!net.fixed && leaving.v.kind >= 6)] += (lengths[leaving.v.kind] + 0.92) * (1 - frac);
      for (const v of q) {
        const rescue = !net.fixed && v.kind >= 6,
          bucket = Number(rescue);
        const length = lengths[v.kind];
        let offset = gap[bucket] + length / 2;
        const age = net.t - 1 + frac - v.arrived;
        if (net.approach && v.arrived && age < net.approach)
          offset += Math.max(0, 62 - offset) * (1 - Math.max(0, age) / net.approach) ** 1.5;
        else if (v.arrived === net.t - 1) offset += Math.max(0, 22 - offset) * (1 - frac) ** 2;
        if (offset < 81) add(v, pose(d, v.turn, -offset, rescue), rescue);
        gap[bucket] += length + 0.92;
        if (!rescue && gap[0] > 81) break;
      }
    }
    for (const m of net.movements) {
      const age = net.t - 1 + frac - m.t,
        rescue = !net.fixed && m.v.kind >= 6;
      const run = -lengths[m.v.kind] / 2 + age * 9.6 - (m.t === m.v.arrived ? Math.max(0, 1 - age) * 10 : 0);
      add(m.v, pose(m.d, m.v.turn, run, rescue), rescue);
    }
  }
  function line(c, points, color, w, dash = []) {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.setLineDash(dash);
    c.beginPath();
    points.forEach((p) => c.lineTo(p.x, p.z));
    c.stroke();
    c.setLineDash([]);
  }
  function strip(c, d, offset, from, to, color, w, dash) {
    const n = Math.ceil(Math.abs(to - from));
    line(
      c,
      Array.from({ length: n + 1 }, (_, i) => point(d, from + ((to - from) * i) / n, offset)),
      color,
      w,
      dash,
    );
  }
  function across(c, d, s, start, end, color, w) {
    line(c, [point(d, s, start), point(d, s, end)], color, w);
  }
  function trace(c, d, turn, rescue = false) {
    const { path } = curve(d, turn, rescue);
    const color = rescue ? "#ff5463" : "#4df5b0";
    c.save();
    c.lineCap = "round";
    line(c, path.slice(0, -4), "rgba(17,36,50,.36)", 1.06);
    line(c, path.slice(0, -4), color, 0.61);
    const p = path.at(-5);
    c.translate(p.x, p.z);
    c.rotate(-p.yaw);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, 2.1);
    c.lineTo(-1.23, -0.4);
    c.lineTo(1.23, -0.4);
    c.fill();
    c.restore();
  }
  function focus(net) {
    const e = net.emergencyState();
    if (e) return { d: e.d, turn: e.v.turn, rescue: true };
    return net.currentMovement();
  }
  let base;
  function ground() {
    if (base) return base;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 3072;
    const c = canvas.getContext("2d", { willReadFrequently: true });
    c.translate(1536, 1536);
    c.scale(3072 / span, 3072 / span);
    c.fillStyle = "#8ea965";
    c.fillRect(-100, -100, 200, 200);
    let seed = 657;
    const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 4200; i++) {
      c.fillStyle = ["#38573b18", "#f7d47127", "#795d3923", "#52784337"][i % 4];
      c.beginPath();
      c.arc(rng() * 200 - 100, rng() * 200 - 100, rng() * 4, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = "#d7c4a8";
    c.fillRect(11, -100, 92, 94);
    c.fillStyle = "#d1c5af";
    c.fillRect(-100, 32, 85, 68);
    const service = () => {
      c.beginPath();
      c.moveTo(-69, -24.5);
      c.bezierCurveTo(-46, -8, -41, 1, -25, 11);
      c.bezierCurveTo(-16, 16, -9, 24, -5.4, 42);
    };
    const asphalt = "#50555c";
    for (const [w, col] of [
      [10, "#d3bd94"],
      [8.5, "#34393e"],
      [7.9, asphalt],
      [0.12, "#f3efe0"],
    ]) {
      service();
      c.lineWidth = w;
      c.strokeStyle = col;
      c.stroke();
    }
    for (const pass of [0, 1, 2]) {
      for (let d = 0; d < 4; d++) {
        const w = width(d);
        strip(c, d, 0, 0, 117, ["#d4c6ae", "#363c42", asphalt][pass], 2 * w + [4.6, 0.48, 0][pass]);
      }
    }
    c.save();
    c.lineCap = "round";
    service();
    c.strokeStyle = asphalt;
    c.lineWidth = 7.75;
    c.stroke();
    service();
    c.strokeStyle = "#f0e4bd";
    c.lineWidth = 0.15;
    c.setLineDash([2, 3]);
    c.stroke();
    c.restore();
    // Rounded shoulders, crossings, painted stop lines and striped median noses.
    for (let d = 0; d < 4; d++) {
      const w = width(d);
      for (const sign of [-1, 1]) {
        const outer = w * sign;
        const edges =
          d === 2 && sign === 1
            ? [
                [13, 28],
                [44, 110],
              ]
            : d === 3 && sign === -1
              ? [
                  [13, 38],
                  [66, 110],
                ]
              : [[13, 110]];
        for (const [start, end] of edges) {
          strip(c, d, outer, start, end, "#fbf6e5", 0.31, [1.25, 1.25]);
          strip(c, d, (w - 0.39) * sign, start, end, "#edead9", 0.115);
        }
        strip(c, d, (d % 2 ? 3.15 : 4.32) * sign, 14.5, 110, "#eeecdb", 0.11, [2.65, 3.55]);
      }
      const mid = d % 2 ? 0.28 : 1.68;
      strip(c, d, 0, 14.3, 110, d % 2 ? "#e7c47d" : "#e3d0a5", mid + 0.32);
      strip(c, d, 0, 14.3, 110, d % 2 ? "#58565b" : "#729148", mid);
      if (!(d % 2))
        for (const x of [-0.87, 0.87]) {
          strip(c, d, x, 14.3, 110, "#232c35", 0.35);
          strip(c, d, x, 14.3, 110, "#f6ca54", 0.35, [1.2, 1.2]);
        }
      across(c, d, stop - 0.16, d % 2 ? 0.3 : 1, w - 0.38, "#faf6e9", 0.31);
      const bars = Math.floor((w * 2) / 0.92);
      for (let i = 0; i < bars; i++) strip(c, d, (i - (bars - 1) / 2) * 0.92, 10.25, 12.42, "#f3f0e6", 0.52);
      for (const s of [19.5, 39, 62]) {
        const p = point(d, s, -lane(d));
        c.save();
        c.translate(p.x, p.z);
        c.rotate(-p.yaw);
        line(
          c,
          [
            { x: 0, z: 1.6 },
            { x: 0, z: -1.5 },
          ],
          "#eeeadb",
          0.18,
        );
        line(
          c,
          [
            { x: -0.68, z: -0.55 },
            { x: 0, z: -1.5 },
            { x: 0.68, z: -0.55 },
          ],
          "#eeeadb",
          0.2,
        );
        c.restore();
      }
    }
    const pixels = c.getImageData(0, 0, 3072, 3072);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const grain = (rng() - 0.5) * 22;
      for (let channel = 0; channel < 3; channel++) pixels.data[i + channel] += grain;
    }
    c.putImageData(pixels, 0, 0);
    base = canvas;
    return base;
  }
  const api = {
    names,
    lengths,
    span,
    stop,
    width,
    lane,
    point,
    curve,
    pose,
    vehicles,
    trace,
    strip,
    across,
    focus,
    ground,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Junction = api;
})(globalThis);
