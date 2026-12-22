"use strict";
const $ = (id) => document.getElementById(id);
const { Corridor, travel, capacity, linkSide, names } = Connected;
const { presets, directions, lightFor, exitFor } = Traffic;
const icon = (name) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
  icons[name] +
  "</svg>";
document.querySelectorAll("[data-icon]").forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
const W = 1000,
  H = 310,
  centre = [
    [255, 155],
    [745, 155],
  ],
  half = 26, // junction half-width
  lane = 12, // lane centre from the road centre
  gap = 14, // space per queued vehicle
  crossing = 2; // seconds drawn inside a junction
const colours = ["#5b8def", "#e57b62", "#f4c542", "#f09a3e", "#9aa9bd", "#58bfae", "#fff", "#e5283c", "#3458d8"];
// Vehicles keep left. Each function returns x, y and heading.
const inward = [
  ([x, y], s) => [x + lane, y - s, Math.PI / 2],
  ([x, y], s) => [x + s, y + lane, Math.PI],
  ([x, y], s) => [x - lane, y + s, -Math.PI / 2],
  ([x, y], s) => [x - s, y - lane, 0],
];
const outward = [
  ([x, y], s) => [x - lane, y - s, -Math.PI / 2],
  ([x, y], s) => [x + s, y - lane, 0],
  ([x, y], s) => [x + lane, y + s, Math.PI / 2],
  ([x, y], s) => [x - s, y + lane, Math.PI],
];
function vehicle(c, [x, y, angle], v) {
  const length = v.kind === 3 || v.kind === 7 ? 13 : v.kind === 4 ? 12 : [1, 5].includes(v.kind) ? 7 : 10,
    width = [1, 5].includes(v.kind) ? 3.5 : 6.5;
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  if (v.kind >= 6) {
    c.fillStyle = "#ff374b55";
    c.beginPath();
    c.arc(0, 0, 13, 0, 7);
    c.fill();
  }
  c.fillStyle = colours[v.kind];
  c.beginPath();
  c.roundRect(-length / 2, -width / 2, length, width, 2);
  c.fill();
  c.fillStyle = v.kind === 6 ? "#e5283c" : "#26344b";
  c.fillRect(length / 2 - 3.5, -width / 2 + 1, 2, width - 2);
  c.restore();
}
function drawPair(canvas, pair, frac) {
  if (!canvas.clientWidth) return;
  const scale = (Math.min(2, devicePixelRatio || 1) * canvas.clientWidth) / W;
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const c = canvas.getContext("2d");
  c.scale(scale, scale);
  c.fillStyle = "#b9d8b2";
  c.fillRect(0, 0, W, H);
  c.fillStyle = "#4a5160";
  c.fillRect(0, centre[0][1] - half, W, half * 2);
  for (const [x] of centre) c.fillRect(x - half, 0, half * 2, H);
  c.strokeStyle = "#e9edf3";
  c.setLineDash([9, 9]);
  c.lineWidth = 1.5;
  const dash = (a, b, u, v) => {
    c.beginPath();
    c.moveTo(a, b);
    c.lineTo(u, v);
    c.stroke();
  };
  dash(0, 155, centre[0][0] - half, 155);
  dash(centre[0][0] + half, 155, centre[1][0] - half, 155);
  dash(centre[1][0] + half, 155, W, 155);
  for (const [x] of centre) {
    dash(x, 0, x, 155 - half);
    dash(x, 155 + half, x, H);
  }
  c.setLineDash([]);
  const span = centre[1][0] - centre[0][0] - half * 2;
  pair.nets.forEach((net, j) => {
    const n = net.nodes[0],
      at = centre[j];
    for (let d = 0; d < 4; d++) {
      const light = lightFor(n, d);
      const [x, y, angle] = inward[d](at, half + 2);
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      c.fillStyle = n.closed[d]
        ? "#ff7a2f"
        : { red: "#ff4d62", amber: "#ffb53f", green: "#2ff0a0" }[light];
      c.fillRect(-2, -lane + 1, n.closed[d] ? 8 : 5, lane * 2 - 2);
      c.restore();
      n.q[d].slice(0, 16).forEach((v, i) => vehicle(c, inward[d](at, half + 13 + i * gap), v));
    }
    for (const m of net.movements) {
      const age = pair.t - m.t - 1 + frac,
        exit = exitFor(m.d, m.v.turn);
      if (age > crossing + 3 || (age > crossing && exit === linkSide[j])) continue;
      if (age > crossing) {
        vehicle(c, outward[exit](at, half + (age - crossing) * 38), m.v);
        continue;
      }
      const a = inward[m.d](at, half),
        b = outward[exit](at, half),
        p = Math.max(0, age / crossing),
        mid = m.v.turn === "straight" ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : m.d % 2 ? [b[0], a[1]] : [a[0], b[1]];
      const curve = (k) => (1 - p) ** 2 * a[k] + 2 * p * (1 - p) * mid[k] + p * p * b[k];
      const slope = (k) => 2 * (1 - p) * (mid[k] - a[k]) + 2 * p * (b[k] - mid[k]);
      vehicle(c, [curve(0), curve(1), Math.atan2(slope(1), slope(0))], m.v);
    }
    // Vehicles driving towards this junction along the connecting road.
    const side = linkSide[j],
      tail = half + 13 + Math.min(16, n.q[side].length) * gap;
    for (const { v, at: due } of pair.road[j]) {
      const age = pair.t - (due - travel) - 1 + frac;
      if (age < crossing) continue;
      const p = Math.min(1, (age - crossing) / (travel - crossing));
      const start = half + span;
      vehicle(c, inward[side](at, start + (Math.min(tail, start) - start) * p), v);
    }
  });
  c.textBaseline = "middle";
  pair.nets.forEach((net, j) => {
    const n = net.nodes[0],
      [x, y] = centre[j];
    const spots = [
      [x + 62, 20],
      [x + (j ? 150 : 110), y + 46],
      [x - 62, H - 20],
      [x - (j ? 110 : 150), y - 46],
    ];
    spots.forEach(([a, b], d) => {
      const light = lightFor(n, d);
      c.fillStyle = light === "green" ? "#067958" : "#fff";
      c.beginPath();
      c.roundRect(a - 40, b - 12, 80, 24, 7);
      c.fill();
      c.fillStyle = { red: "#ed4357", amber: "#f1a731", green: "#47eaa1" }[light];
      c.beginPath();
      c.arc(a - 29, b, 4, 0, 7);
      c.fill();
      c.fillStyle = light === "green" ? "#fff" : "#29334b";
      c.font = "bold 13px Manrope, sans-serif";
      c.textAlign = "left";
      c.fillText(directions[d], a - 20, b + 1);
      c.textAlign = "right";
      c.fillText(n.q[d].length, a + 34, b + 1);
    });
    c.fillStyle = "#fff";
    c.font = "bold 22px Manrope, sans-serif";
    c.textAlign = "center";
    c.fillText("AB"[j], x, y + 1);
  });
}

$("scenario").innerHTML = Object.entries(presets)
  .map(([id, p]) => '<option value="' + id + '">' + p.name + "</option>")
  .join("");
$("maps").innerHTML = ["AI timing", "Fixed timing"]
  .map((name) => '<section><div class="line"><h2>' + name + "</h2><span></span></div><canvas></canvas></section>")
  .join("");
const views = [...$("maps").children];
let sim = new Corridor().run(60),
  running = !matchMedia("(prefers-reduced-motion: reduce)").matches,
  speed = 2,
  frac = 0,
  last = performance.now();
const rows = [
  ["wait", "Average wait per vehicle (s)", 1],
  ["exits", "Vehicles through", 0, true],
  ["throughput", "Throughput (vehicles/hour)", 0, true],
  ["peak", "Maximum queue (vehicles)", 0],
  ["queued", "Waiting now (vehicles)", 0],
  ["journey", "Average trip time (s)", 1],
  ["fullSeconds", "Time a connecting lane was full (s)", 0],
  ["ems", "Emergency wait per junction (s)", 1],
];
function status(net) {
  const n = net.nodes[0];
  if (n.phase === "walk") return "people crossing";
  if (n.phase === "red") return "all red";
  return directions[n.direction] + " " + n.phase;
}
function change(a, b, better) {
  if (a === null || b === null || (!b && !a)) return "—";
  if (!b) return "—";
  const diff = Math.round(((a - b) * 100) / b);
  const tone = !diff ? "" : diff > 0 === Boolean(better) ? "good" : "bad";
  return '<span class="delta ' + tone + '">' + (diff > 0 ? "+" : "") + diff + "%</span>";
}
function draw() {
  sim.pairs.forEach((pair, i) => drawPair(views[i].querySelector("canvas"), pair, running ? frac : 0.98));
}
function refresh() {
  $("elapsed").textContent = [Math.floor(sim.t / 60), sim.t % 60].map((x) => String(x).padStart(2, "0")).join(":");
  $("play").innerHTML = icon(running ? "Pause" : "Play") + "<span>" + (running ? "Pause" : "Play") + "</span>";
  sim.pairs.forEach((pair, i) => {
    views[i].querySelector("span").innerHTML =
      pair.nets.map((net, j) => names[j] + ": <b>" + status(net) + "</b>").join(" &nbsp;·&nbsp; ") +
      " &nbsp;·&nbsp; Road to B: <b>" +
      pair.load(1) +
      " of " +
      capacity +
      "</b> &nbsp;·&nbsp; Road to A: <b>" +
      pair.load(0) +
      " of " +
      capacity +
      "</b>";
  });
  const [a, b] = sim.pairs.map((pair) => pair.metrics());
  const show = (v, digits) => (v === null ? "—" : v.toFixed(digits));
  $("results").innerHTML =
    "<table><thead><tr><th>Measure</th><th>AI timing</th><th>Fixed timing</th><th>Change</th></tr></thead><tbody>" +
    rows
      .map(
        ([k, label, digits, better]) =>
          "<tr><td>" +
          [label, show(a[k], digits), show(b[k], digits), change(a[k], b[k], better)].join("</td><td>") +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table>";
  const closed = sim.ai.nets[1].nodes[0].closed[linkSide[1]];
  $("block").setAttribute("aria-pressed", String(closed));
  $("block").querySelector("span").textContent = closed ? "Reopen the road into B" : "Block the road into B";
  draw();
}
function restart() {
  sim = new Corridor({ scenario: $("scenario").value });
  frac = 0;
  if (+$("volume").value !== 100) sim.add({ type: "volume", value: +$("volume").value });
  refresh();
}
$("scenario").onchange = $("reset").onclick = restart;
$("volume").oninput = () => {
  $("percent").textContent = $("volume").value + "%";
  $("volume").style.setProperty("--level", $("volume").value / 2 + "%");
};
$("volume").onchange = () => sim.add({ type: "volume", value: +$("volume").value });
$("speed").onchange = () => (speed = +$("speed").value);
$("play").onclick = () => {
  running = !running;
  refresh();
};
$("step").onclick = () => {
  running = false;
  sim.tick();
  refresh();
};
$("ambulance").onclick = () => {
  sim.add({ type: "ems", j: 0, d: 3, kind: 6, turn: "straight", next: "straight" });
  refresh();
};
$("block").onclick = () => {
  const d = linkSide[1];
  sim.add({ type: "lane", j: 1, d, closed: !sim.ai.nets[1].nodes[0].closed[d] });
  refresh();
};
addEventListener("resize", () => requestAnimationFrame(draw));
document.addEventListener("visibilitychange", () => (last = performance.now()));
function frame(now) {
  const dt = Math.min(250, now - last) / 1000;
  last = now;
  if (running && !document.hidden) {
    frac += speed * dt;
    const count = Math.floor(frac);
    frac -= count;
    if (count) {
      sim.run(count);
      if (sim.t >= 86400) running = false;
      refresh();
    } else draw();
  }
  requestAnimationFrame(frame);
}
refresh();
document.fonts.ready.then(draw);
requestAnimationFrame(frame);
