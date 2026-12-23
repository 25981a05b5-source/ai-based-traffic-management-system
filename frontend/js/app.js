"use strict";
const $ = (id) => document.getElementById(id);
const { Simulation, presets, directions, kindNames, clock } = Traffic;
const icon = (name) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
  icons[name] +
  "</svg>";
document.querySelectorAll("[data-icon]").forEach((el) => (el.outerHTML = icon(el.dataset.icon)));

const plan = new Plan($("flat"));
const strategies = [
  ["ai", "AI timing"],
  ["fixed", "Fixed timing"],
];
$("duo").innerHTML = strategies
  .map(
    ([key, name]) =>
      '<section aria-label="' +
      name +
      '"><h2>' +
      name +
      '</h2><p></p><canvas></canvas><dl></dl></section>',
  )
  .join("");
const pair = [...$("duo").children].map((el, i) => ({
  el,
  key: strategies[i][0],
  plan: new Plan(el.querySelector("canvas"), plan),
}));
let city = null,
  use3d = false;
function chooseMap(is3D) {
  use3d = Boolean(is3D && city);
  $("mapControls").hidden = !city;
  $("street").hidden = !use3d;
  $("flat").hidden = use3d;
  $("homeView").hidden = $("zoomIn").hidden = $("zoomOut").hidden = !use3d;
  $("viewMode").textContent = use3d ? "2D" : "3D";
  $("viewMode").title = use3d ? "Switch to overhead view" : "Switch to 3D";
}
try {
  if (window.StreetView) city = new StreetView($("world"), $("street"));
} catch (error) {
  console.warn("Using the 2D view", error);
}
chooseMap(true);
$("world").addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  chooseMap(false);
  $("mapControls").hidden = true;
  draw();
  toast("3D unavailable · switched to 2D");
});
$("world").addEventListener("webglcontextrestored", () => {
  chooseMap(true);
  draw();
});
$("viewMode").onclick = () => {
  chooseMap(!use3d);
  draw();
};
$("homeView").onclick = () => {
  city.reset();
  draw();
};
$("zoomIn").onclick = () => city.setZoom(city.zoom + 0.2);
$("zoomOut").onclick = () => city.setZoom(city.zoom - 0.2);

const options = (arr, value = 0) =>
  arr
    .map(
      (label, i) =>
        '<option value="' + i + '" ' + (i === value ? "selected" : "") + ">" + label + "</option>",
    )
    .join("");
$("scenario").innerHTML =
  '<option value="story">' + Story.name + "</option>" +
  Object.entries(presets)
  .map(([id, p]) => '<option value="' + id + '">' + p.name + "</option>")
  .join("");
let sim = Story.create(),
  view = "ai",
  page = "simulator",
  logType = "ai";
let running = !matchMedia("(prefers-reduced-motion: reduce)").matches,
  speed = 1;
let frac = 0,
  intro = 0, // seconds to show the starting queues before the example runs
  last = performance.now(),
  lastFrame = 0,
  timer,
  applyAction,
  dragVolume = false;
const fields = [
  ["wait", "Average wait", "s"],
  ["exits", "Vehicles passed", "vehicles"],
  ["throughput", "Throughput", "vehicles/hour"],
  ["peak", "Maximum queue", "vehicles"],
  ["queued", "Waiting now", "vehicles"],
  ["unfinished", "Unfinished trips", "veh"],
  ["longest", "Longest single wait", "s"],
  ["journey", "Mean trip time · completed", "s"],
  ["person", "Mean wait per rider", "s"],
  ["ped", "Pedestrian wait", "s"],
  ["walkMax", "Longest pedestrian wait", "s"],
  ["ems", "Emergency vehicle wait", "s"],
  ["stops", "Total queue stops", ""],
  ["idle", "Total queued time", "veh·s"],
];
function time(t) {
  return clock(sim.scenario, t);
}
function toast(message) {
  clearTimeout(timer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  timer = setTimeout(() => ($("toast").hidden = true), 4100);
}
function segments(id, key, value) {
  $(id)
    .querySelectorAll("button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset[key] === String(value))));
}
function plot(data, w, h, max, min = 0) {
  return data
    .map(
      (v, i) =>
        (i ? "L" : "M") +
        ((w * i) / Math.max(1, data.length - 1)).toFixed(2) +
        " " +
        (h - ((v - min) / (max - min || 1)) * (h - 4) - 2).toFixed(2),
    )
    .join("");
}
const higherIsBetter = ["exits", "throughput"];
function delta(a, b, key) {
  if (!b && a) return '<span class="delta">No baseline</span>';
  const diff = b ? Math.round(((a - b) * 100) / b) : 0;
  if (!diff) return '<span class="delta">0%</span>';
  return (
    '<span class="delta ' +
    (diff < 0 !== higherIsBetter.includes(key) ? "good" : "bad") +
    '">' +
    icon(diff > 0 ? "ArrowUp" : "ArrowDown") +
    Math.abs(diff) +
    "%</span>"
  );
}

function asDuration(seconds) {
  const s = Math.ceil(seconds);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
// Side by side, the signal panel and officer controls follow the AI junction.
const shown = () => sim[view === "both" ? "ai" : view];
function signalText(n) {
  if (n.phase === "walk") return "People crossing";
  if (n.phase === "red") return "All lanes stopped";
  return directions[n.direction] + " " + n.phase;
}
function compareSides() {
  for (const { el, key } of pair) {
    const m = sim[key].metrics();
    el.querySelector("p").textContent = signalText(sim[key].nodes[0]);
    el.querySelector("dl").innerHTML = ["queued", "peak", "wait", "exits", "throughput"]
      .map((k) => {
        const [, label, unit] = fields.find(([id]) => id === k);
        const short = { s: " s", "vehicles/hour": " /hour" }[unit] ?? "";
        return "<div><dt>" + label + "</dt><dd>" + fmt(m, k) + "<small>" + short + "</small></dd></div>";
      })
      .join("");
  }
}
// Captions for the opening example. They disappear if the traffic is changed.
function storyPanel() {
  const result = Story.match(sim);
  $("story").hidden = !result;
  document.querySelector(".mapcard").classList.toggle("storyOn", Boolean(result));
  if (!result) return;
  const key = view === "both" ? "ai" : view;
  const { title, text } = Story.caption(sim, key);
  // Avoid repeating unchanged captions to screen readers.
  if ($("storyTitle").textContent !== title) $("storyTitle").textContent = title;
  if ($("storyText").textContent !== text) $("storyText").textContent = text;
  $("storyActions").hidden = sim.t < result[key].done;
  $("storyRoads").innerHTML = Story.roads(sim, key)
    .map(
      (r) =>
        '<li class="' + r.state + '"><span><i class="dot ' + r.light + '"></i>' + r.name + "</span><strong>" + r.cars +
        (r.cars === 1 ? " car" : " cars") + "</strong><small>" + r.text + "</small></li>",
    )
    .join("");
}
// Pause when the watched signal has cleared every car. Play continues to the fixed-timing result.
function storyStop() {
  const result = Story.match(sim);
  if (!result) return null;
  const ends = view === "ai" ? [result.ai.done, result.fixed.done] : [result.fixed.done];
  return ends.find((t) => t > sim.t) ?? null;
}
function stats() {
  if (view === "both") return compareSides();
  const net = shown(),
    n = net.nodes[0],
    m = net.metrics();
  const story = Story.match(sim);
  const target = asDuration(story ? Story.target : Traffic.waitTarget);
  const status = story && !net.fixed ? (m.wait > Story.target ? "over" : "normal") : m.waitStatus;
  const note = {
    normal: "Target " + target,
    protect: "Protect " + target,
    over: "Over " + target,
    officer: "Target paused",
    fixed: "Fixed timing",
  }[status];
  const lanes = n.q
    .map(
      (q, d) =>
        '<div class="stat"><div><span><i class="dot ' +
        Traffic.lightFor(n, d) +
        '"></i>' +
        directions[d] +
        "</span><strong>" +
        q.length +
        "</strong><small>waiting</small></div></div>",
    )
    .join("");
  $("stats").innerHTML =
    lanes +
    '<div class="stat average ' +
    status +
    '"><div><span>Average wait</span><strong>' +
    asDuration(story ? Math.round(m.wait) : m.wait) + // match the rounded captions
    "</strong><small>" +
    note +
    "</small></div></div>";
}

function officerChange(allowed, next = null) {
  sim.add({ type: "officer", j: 0, allowed, next });
  if (view !== "ai") setView("ai");
  else refresh();
}
const allLanes = (value) => directions.map(() => value);
$("laneControls").innerHTML = directions
  .map(
    (name, d) =>
      '<div class="laneRow"><span><i class="dot"></i>' +
      name +
      " <b></b></span>" +
      '<button data-hold="' +
      d +
      '"></button><button data-next="' +
      d +
      '">Go next</button></div>',
  )
  .join("");
$("laneControls").onclick = (e) => {
  const manual = sim.ai.nodes[0].manual;
  if (!manual || !e.target.matches("button")) return;
  const hold = e.target.dataset.hold !== undefined;
  const d = Number(hold ? e.target.dataset.hold : e.target.dataset.next);
  const allowed =
    manual.legacy === undefined ? manual.allowed.slice() : directions.map((_, i) => i === manual.legacy);
  if (hold) {
    allowed[d] = !allowed[d];
    officerChange(allowed, manual.next === d ? null : manual.next);
  } else {
    allowed[d] = true;
    officerChange(allowed, manual.next === d ? null : d);
  }
};
$("stopAll").onclick = () => officerChange(allLanes(false));
$("allowAll").onclick = () => officerChange(allLanes(true));
$("resumeAI").onclick = () => change({ type: "manual", j: 0, direction: null }, "AI timing resumed");
function officerControls(n) {
  const active = Boolean(n.manual);
  document.querySelector(".controls").classList.toggle("officer", active);
  $("officerPanel").hidden = !active;
  $("takeControl").hidden = active;
  if (!active) return;
  const { allowed, next, legacy } = n.manual;
  [...$("laneControls").children].forEach((row, d) => {
    const [hold, go] = row.querySelectorAll("button");
    const current = Traffic.lightFor(n, d);
    const enabled = legacy === undefined ? allowed[d] : d === legacy;
    row.querySelector(".dot").className = "dot " + current;
    row.querySelector("b").textContent = n.q[d].length;
    row.classList.toggle("held", !enabled || n.closed[d]);
    hold.disabled = n.closed[d];
    hold.textContent = n.closed[d] ? "Closed" : enabled ? "Hold" : "Allow";
    hold.setAttribute("aria-label", hold.textContent + " " + directions[d]);
    go.disabled = n.closed[d] || current === "green";
    go.textContent = current === "green" ? "Green" : next === d ? "Next ✓" : "Go next";
    go.setAttribute("aria-label", directions[d] + " " + go.textContent);
    go.setAttribute("aria-pressed", String(next === d));
  });
}
function controlStatus() {
  const net = shown(),
    n = net.nodes[0],
    p = net.priority();
  let title = "All lanes stopped",
    text = "Waiting to start";
  if (n.phase === "green") {
    title = directions[n.direction] + " is green";
    const waiting = n.q[n.direction].length;
    text = waiting + " waiting in this lane";
    if (p && !net.fixed) text = kindNames[p.v.kind] + " priority from " + directions[p.d].toLowerCase();
    else if (n.manual)
      text =
        n.manual.next !== null
          ? directions[n.manual.next] + " requested next"
          : "Officer control · " + waiting + " waiting";
    else if (net.fixed) text = sim.options.fixed - n.age + " s left on the timer";
    else if (n.walk.length) text = "Pedestrian waiting to cross";
    else if (waiting)
      text = waiting + " waiting · longest wait " + (sim.t - n.q[n.direction][0].arrived) + " s";
    else text = "This lane is clear";
  } else if (n.phase === "amber") {
    title = directions[n.direction] + " is amber";
    text = "Clearing the junction";
  } else if (n.phase === "walk") {
    title = "People crossing";
    text = "All lanes stopped for " + (n.duration - n.age) + " more seconds";
  } else if (n.closed.every(Boolean)) text = "All four lanes are closed";
  else if (n.manual && !n.manual.allowed.some((yes, d) => yes && !n.closed[d]))
    text = "Officer holding all lanes";
  else if (sim.t) text = "Changing the signal";
  officerControls(n);
  $("lights").className = "housing " + n.phase;
  const activeEmergency = net.emergencyState();
  const movement = net.currentMovement();
  let caption = movement
    ? { left: "Left turn", straight: "Straight", right: "Right turn" }[movement.turn] +
      " · " +
      directions[movement.d] +
      " → " +
      directions[movement.exit]
    : "";
  if (activeEmergency) {
    const { d, v, state } = activeEmergency;
    const exit = Traffic.exitFor(d, v.turn);
    caption = kindNames[v.kind] + " · " + directions[d] + " → " + directions[exit];
    $("liveSignal").classList.add("priority");
    if (state === "crossing") text = "Emergency vehicle crossing";
    else if (n.phase !== "walk")
      text =
        n.phase === "green" && n.direction === d
          ? "Emergency route open"
          : "Emergency first · " + directions[d] + " next";
  } else $("liveSignal").classList.remove("priority");
  $("liveSignal").innerHTML =
    "<h2>" +
    (view === "both" ? "AI: " : "") +
    title +
    "</h2><p>" +
    text +
    "</p>" +
    (caption ? '<div class="turnCaption">' + caption + "</div>" : "");
  const tags = [];
  if (n.manual && activeEmergency) tags.push("Emergency override · officer settings saved");
  if (p && net.fixed) tags.push(kindNames[p.v.kind] + " waiting on " + directions[p.d].toLowerCase());
  if (net.waitStatus() === "over") tags.push("Average wait exceeds 1:30. Check traffic volume and closures.");
  if (n.walk.length && n.phase !== "green") tags.push(n.walk.length + " waiting to cross");
  n.closed.forEach((blocked, d) => {
    if (blocked) tags.push(directions[d] + " lane closed");
  });
  for (const request of net.emergencies.values())
    if (n.closed[request.d]) tags.push(kindNames[request.v.kind] + " waiting at " + directions[request.d]);
  $("active").textContent = tags.join(" · ");
  const counts = n.q.map((q, i) => directions[i] + ": " + q.length + " waiting").join(", ");
  $("map").setAttribute("aria-label", title + ". " + counts);
}
function fmt(m, key) {
  if (m[key] === null) return "—";
  if (key === "throughput") return m[key].toFixed(0);
  return ["wait", "person", "ped", "journey", "ems"].includes(key) ? m[key].toFixed(1) : m[key];
}
function analytics() {
  const a = sim.ai.metrics(),
    b = sim.fixed.metrics();

  const main = ["wait", "exits", "throughput", "peak", "queued", "ped", "ems"];
  const table = (data) =>
    "<table><thead><tr><th>Measure</th><th>AI timing</th><th>Fixed timing</th><th>Change</th></tr></thead><tbody>" +
    data
      .map(
        ([k, label, unit]) =>
          "<tr><td>" +
          label +
          (unit ? " (" + unit + ")" : "") +
          "</td><td>" +
          fmt(a, k) +
          "</td><td>" +
          fmt(b, k) +
          "</td><td>" +
          (a[k] === null || b[k] === null ? "—" : delta(a[k], b[k], k)) +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table>";
  $("comparison").innerHTML =
    table(fields.filter(([k]) => main.includes(k))) +
    '<div class="note">Both strategies received the same ' +
    sim.ai.entries +
    " vehicles. Average wait includes vehicles still in line. Throughput is the average rate since the start.</div>";
  if (!document.querySelector(".extra").open) return;
  $("extraTable").innerHTML =
    "<table><thead><tr><th>Lane</th><th>Waiting with AI</th><th>Waiting with fixed timing</th></tr></thead><tbody>" +
    directions
      .map(
        (d, i) =>
          "<tr><td>" +
          d +
          "</td><td>" +
          sim.ai.nodes[0].q[i].length +
          "</td><td>" +
          sim.fixed.nodes[0].q[i].length +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table>" +
    table(fields.filter(([k]) => !main.includes(k)));
  const lines = sim.networks.map((n) => n.traces.map((t) => t.queued));
  const max = Math.max(...lines.flat(), 1);
  const width = innerWidth < 640 ? 420 : 970;
  $("chart").innerHTML =
    lines[0].length < 2
      ? '<div class="note">Run for six seconds to see queue history.</div>'
      : `<svg viewBox="0 0 ${width + 46} 200" role="img" aria-label="Vehicles queued in both simulations">
    <g transform="translate(39,10)">${[0, 0.5, 1].map((f) => `<line y1="${f * 156 + 2}" y2="${f * 156 + 2}" x2="${width}" stroke="#e6e9f2"/><text x="-6" y="${f * 156 + 6}" text-anchor="end" fill="#67728a" font-size="11">${Math.round((1 - f) * max)}</text>`).join("")}
    ${lines.map((l, i) => `<path d="${plot(l, width, 160, max)}" fill="none" stroke="${i ? "#9ba7ba" : "#6746ea"}" stroke-width="2" stroke-linejoin="round"/>`).join("")}
    <text y="181" font-size="12" fill="#67728a">${time(sim.t - (sim.t % 3) - 3 * (lines[0].length - 1))}</text>
    <text y="181" x="${width}" text-anchor="end" font-size="12" fill="#67728a">${time(sim.t - (sim.t % 3))}</text></g></svg>`;
  $("forecast").innerHTML =
    `<table><thead><tr><th>Upcoming window</th><th>Vehicles expected</th><th>Last forecast / actual</th></tr></thead><tbody>${sim.model.next
      .map((v, i) => {
        const last = sim.model.errors[i];
        return `<tr><td>${i * 5}–${(i + 1) * 5} min</td><td>${v}</td><td>${last ? last.forecast + " / " + last.actual : "Pending"}</td></tr>`;
      })
      .join("")}</tbody></table>
   <div class="note">Time-of-day regression uses seven synthetic reference days and recent arrivals. Every five minutes, the model checks earlier predictions against the completed window. These estimates describe simulated traffic only.</div>`;
}
function historyView() {
  $("replayText").textContent =
    sim.events.length +
    " scheduled inputs · " +
    sim.index +
    " applied. Replay uses the same seed, traffic changes and incidents. Saved JSON includes settings and the complete input schedule.";
  $("entries").innerHTML =
    sim[logType].log
      .map(
        (e) =>
          `<div><time>${time(e.t)}</time><span class="tag">${e.j === null ? "Traffic" : "Junction"}</span><span>${e.msg}</span></div>`,
      )
      .join("") || "<div>No events yet.</div>";
}
function showVolume(value) {
  $("volume").value = value;
  $("percent").textContent = sim.external ? "Set by scenario" : value + "%";
  $("inflow").disabled = sim.external;
  $("inflow").classList.toggle(
    "custom",
    sim.inflow.some((v) => v !== 100),
  );
  $("volume").style.setProperty("--level", value / 2 + "%");
  $("volume").disabled = sim.external;
}
function refresh() {
  if (sim.t === 86400) running = false;
  $("elapsed").textContent = [Math.floor(sim.t / 60), sim.t % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  $("play").innerHTML =
    icon(running ? "Pause" : "Play") + "<span>" + (running ? "Pause" : "Play") + "</span>";
  $("play").setAttribute("aria-label", running ? "Pause" : "Play");
  $("step").disabled = sim.t === 86400;
  if (!dragVolume) showVolume(sim.volume);
  if (page === "simulator") {
    storyPanel();
    stats();
    controlStatus();
    draw();
  } else if (page === "analytics") analytics();
  else historyView();
}
function draw() {
  if (page !== "simulator") return;
  const part = running ? frac : 0.98;
  if (view === "both") pair.forEach((side) => side.plan.draw(sim[side.key], part));
  else (use3d ? city : plan).draw(sim[view], part);
}
function openPage() {
  const info = { simulator: "Hanumanthawaka Junction", analytics: "Results", log: "Event log" };
  page = location.hash.slice(1);
  if (!Object.hasOwn(info, page)) page = "simulator";
  document.querySelectorAll(".page").forEach((el) => (el.hidden = el.id !== page));
  $("cameraLink").hidden = $("connectedLink").hidden = page !== "simulator";
  $("compare").hidden = page === "analytics";
  $("demo").hidden = page !== "simulator";
  document.querySelector(".back").hidden = page === "simulator";
  $("more").open = false;
  $("title").textContent = info[page];
  scrollTo(0, 0);
  refresh();
}
function setView(key) {
  view = key;
  segments("view", "view", key);
  $("duo").hidden = key !== "both";
  $("map").hidden = $("stats").hidden = key === "both";
  refresh();
}
function start(next, play = true) {
  demoEnd = null;
  sim = next;
  running = play;
  frac = 0;
  intro = Story.match(sim) && !sim.t ? 5 : 0;
  last = performance.now();
  $("scenario").value = Story.match(sim) ? "story" : sim.scenario;

  refresh();
}
function change(e, message) {
  sim.add(e);
  toast(message + (running ? "" : " · Press Play or Step to advance."));
  refresh();
}
function modal(title, html, action, callback) {
  $("more").open = false;
  $("modalTitle").textContent = title;
  $("fields").innerHTML = html;
  $("apply").textContent = action;
  $("error").textContent = "";
  applyAction = callback;
  $("modal").showModal();
}
$("form").onsubmit = (e) => {
  e.preventDefault();
  try {
    applyAction(new FormData($("form")));
    $("modal").close();
  } catch (error) {
    $("error").textContent = error.message;
  }
};
$("close").onclick = $("cancel").onclick = () => $("modal").close();
function eventDialog(type) {
  const j = 0,
    n = sim.ai.nodes[j],
    site = "Junction";
  const select = (title, name, labels, pick) =>
    "<label>" + title + '<select name="' + name + '">' + options(labels, pick) + "</select></label>";
  if (type === "lane") {
    const d = n.closed.includes(true) ? n.closed.indexOf(true) : 3;
    modal(
      "Lane closure",
      `<p>Vehicles on this lane must wait until you reopen it.</p>
      ${select(
        "Approach",
        "d",
        directions.map((v, i) => v + (n.closed[i] ? " · lane closed" : " · lane open")),
        d,
      )}`,
      n.closed[d] ? "Reopen lane" : "Close lane",
      (f) => {
        const d = +f.get("d"),
          closed = !n.closed[d];
        change(
          { type, j, d, closed },
          site + " · " + directions[d] + " lane " + (closed ? "closed" : "reopened"),
        );
      },
    );
    $("fields").querySelector("select").onchange = (e) =>
      ($("apply").textContent = n.closed[+e.target.value] ? "Reopen lane" : "Close lane");
  } else if (type === "walk") {
    modal(
      "Pedestrian",
      `<p>All vehicles stop for 12 seconds so people can cross.</p>
      <label class="check"><input type="checkbox" name="slow">Allow extra time (18 seconds)</label>`,
      "Request crossing",
      (f) => change({ type, j, slow: f.has("slow") }, site + " · Crossing requested"),
    );
  } else if (type === "manual") {
    if (n.manual) setView("ai");
    else officerChange(allLanes(true));
  } else {
    modal(
      "Emergency",
      `<p>Emergency vehicles get priority on open lanes. They can pass waiting traffic and override officer holds. Active crossings finish first. Closed approaches stay blocked. Fixed timing keeps its schedule.</p>
      ${select("Vehicle", "kind", kindNames.slice(6))}
      ${select(
        "Arriving from",
        "d",
        directions.map((name, d) => name + " · " + Junction.names[d]),
        3,
      )}
      ${select("Route", "turn", ["Turn left", "Go straight", "Turn right"], 1)}
      <p id="route"></p>`,
      "Dispatch vehicle",
      (f) => {
        const d = +f.get("d"),
          kind = 6 + Number(f.get("kind"));
        change(
          { type, j, d, kind, turn: Traffic.turns[+f.get("turn")] },
          kindNames[kind] + " dispatched from " + directions[d],
        );
      },
    );
    const el = $("fields").querySelector('[name="d"]');
    const turn = $("fields").querySelector('[name="turn"]');
    el.onchange = turn.onchange = () => {
      const d = +el.value;
      $("route").textContent =
        directions[d] +
        " approach → " +
        directions[Traffic.exitFor(d, Traffic.turns[Number(turn.value)])] +
        " exit";
    };
    el.onchange();
  }
}
$("inflow").onclick = () => {
  modal(
    "Traffic by lane",
    `<p>Set incoming traffic as a percentage of each road’s normal volume. The main slider scales all four approaches.</p>
    <label>Quick setup<select id="flowPreset">${options(["Custom", "All normal", "Busy north and south", "Busy north and west", "Busy south and east"])}</select></label>
    <div class="cols">${Traffic.sources.map(([j, d], i) => `<label>${directions[d]} (%)<input type="number" min="0" max="300" required name="r${i}" value="${sim.inflow[i]}"></label>`).join("")}</div>
    <p>Existing queues still need to clear. Use 0% to stop new vehicles on a road.</p>`,
    "Apply traffic",
    (f) =>
      change(
        { type: "inflow", values: Traffic.sources.map((_, i) => +f.get("r" + i)) },
        "Approach volumes updated",
      ),
  );
  const presets = [sim.inflow, [100, 100, 100, 100], [300, 0, 300, 0], [300, 0, 0, 140], [0, 150, 300, 0]];
  const inputs = $("fields").querySelectorAll("input");
  $("flowPreset").onchange = (e) => inputs.forEach((el, i) => (el.value = presets[+e.target.value][i]));
  inputs.forEach((el) => (el.oninput = () => ($("flowPreset").value = "0")));
};
$("settings").onclick = () => {
  const o = sim.options;
  const num = (name, label, min, max) =>
    `<label>${label}<input required type="number" name="${name}" min="${min}" max="${max}" value="${o[name]}"></label>`;
  modal(
    "Signal settings",
    `<p>Simulation parameters only. Applying restarts the clock with the same scheduled inputs.</p>
    <div class="cols">${num("min", "Minimum green (s)", 5, 30)}${num("max", "Maximum green (s)", 5, 90)}</div>
    ${num("fixed", "Fixed green per lane (s)", 5, 90)}
    <label class="check"><input type="checkbox" name="bus" ${o.bus ? "checked" : ""}>Give queued buses extra priority</label>
    <p>An emergency may end green early. Signal changes include 3 s amber and 2 s all red. Simulation pauses while this dialog is open.</p>`,
    "Apply & restart",
    (f) => {
      const o = { min: +f.get("min"), max: +f.get("max"), fixed: +f.get("fixed"), bus: f.has("bus") };
      if (sim.options.target) o.target = sim.options.target;
      start(new Simulation({ ...sim.config(), options: o }), running);
    },
  );
};
function download(name, content, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = "AutoPilot-" + name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
let demoEnd = null;
$("demo").onclick = () =>
  modal(
    "Run the demo",
    `
  <p>Watch a pedestrian crossing, a lane closure, an ambulance and an officer taking control.</p>
  <p>This replaces the current run and takes one minute at 2× speed.</p>`,
    "Start demo",
    () => {
      const events = [
        { t: 0, type: "inflow", values: [300, 0, 300, 0] },
        { t: 12, type: "walk", j: 0, slow: true },
        { t: 26, type: "lane", j: 0, d: 1, closed: true },
        { t: 32, type: "ems", j: 0, d: 3, kind: 6 },
        { t: 60, type: "inflow", values: [100, 100, 100, 100] },
        { t: 76, type: "lane", j: 0, d: 1, closed: false },
        { t: 88, type: "officer", j: 0, allowed: [true, false, true, false], next: 0 },
        { t: 110, type: "manual", j: 0, direction: null },
      ];
      $("speed").value = "2";
      speed = 2;

      city?.reset();
      start(new Simulation({ events }));
      setView("ai");
      demoEnd = 120;
    },
  );
$("save").onclick = () => download("scenario.json", JSON.stringify(sim.config(), null, 2));
$("snapshot").onclick = () => download("snapshot.json", JSON.stringify(sim.snapshot(), null, 2));
$("download").onclick = () => {
  const metrics = sim.networks.map((n) => n.metrics());
  const rows = [
    ["Scenario", sim.scenario],
    ["Elapsed seconds", sim.t],
    ["Vehicles entered", sim.ai.entries],
    ["Metric", "Unit", "AI adaptive", "Fixed"],
    ...directions.map((name, d) => [
      name + " waiting",
      "vehicles",
      ...sim.networks.map((net) => net.nodes[0].q[d].length),
    ]),
    ...fields.map(([k, title, unit]) => [title, unit, ...metrics.map((m) => fmt(m, k))]),
  ];
  download("results.csv", "\uFEFF" + rows.map((row) => row.join(",")).join("\r\n"), "text/csv");
};
$("load").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  if (!file) return;
  try {
    if (file.size > 8e6) throw Error();
    const data = JSON.parse(await file.text());
    if (typeof data.scenario !== "string" || !Array.isArray(data.events)) throw Error();
    start(new Simulation(data), false);
    location.hash = "simulator";
    toast("Scenario loaded · Press Play to start");
  } catch {
    toast("Invalid scenario. Load a AutoPilot scenario JSON up to 8 MB.");
  }
  $("file").value = "";
};
$("replay").onclick = () => {
  start(new Simulation(sim.config()));
  location.hash = "simulator";
  toast("Replaying the scheduled inputs");
};
$("volume").oninput = (e) => {
  dragVolume = true;
  showVolume(+e.target.value);
};
$("volume").onchange = (e) => {
  dragVolume = false;
  change({ type: "volume", value: +e.target.value }, "Arrival volume set to " + e.target.value + "%");
};
$("volume").onblur = () => {
  dragVolume = false;
  showVolume(sim.volume);
};
$("scenario").onchange = (e) => {
  $("more").open = false;
  const story = e.target.value === "story";
  start(
    story ? Story.create(sim.options) : new Simulation({ scenario: e.target.value, options: usual(sim.options) }),
    story || running,
  );
  location.hash = "simulator";
  toast("New scenario · Elapsed time and inputs reset");
};
$("storyAgain").onclick = () => start(Story.create(sim.options));
const usual = ({ target, ...options }) => options; // only the example uses the average-wait check
$("storyLeave").onclick = () => start(new Simulation({ options: usual(sim.options) }).run(129));
$("reset").onclick = () => {
  start(
    $("scenario").value === "story"
      ? Story.create(sim.options)
      : new Simulation({ scenario: sim.scenario, options: usual(sim.options) }),
    false,
  );
  toast("Reset to zero · Inputs cleared");
};
$("play").onclick = () => {
  if (sim.t === 86400) start(new Simulation(sim.config()));
  else running = !running;
  refresh();
};
$("step").onclick = () => {
  running = false;
  frac = 0;
  sim.tick();
  refresh();
};
$("speed").onchange = (e) => (speed = +e.target.value);

document.addEventListener("click", (event) => {
  if (!$("more").contains(event.target)) $("more").open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("more").open = false;
});
document.querySelector(".extra").ontoggle = () => {
  if (page === "analytics") analytics();
};
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
document.querySelectorAll("[data-event]").forEach((b) => (b.onclick = () => eventDialog(b.dataset.event)));

document.querySelectorAll("[data-log]").forEach(
  (b) =>
    (b.onclick = () => {
      logType = b.dataset.log;
      segments("logFilter", "log", logType);
      historyView();
    }),
);
window.addEventListener("hashchange", openPage);
window.addEventListener("resize", () => requestAnimationFrame(draw));
document.addEventListener("visibilitychange", () => (last = performance.now()));
function frame(now) {
  const dt = Math.min(250, now - last) / 1000;
  last = now;
  if (running && page === "simulator" && !$("modal").open && !document.hidden) {
    if (intro > 0) intro -= dt;
    else frac += speed * dt;
    const count = Math.floor(frac);
    if (count > 0) {
      const stop = demoEnd ?? storyStop();
      sim.run(stop === null ? count : Math.min(count, stop - sim.t));
      frac -= count;
      if (demoEnd === null && stop !== null && sim.t >= stop) {
        running = false;
        frac = 0;
      }
      if (demoEnd !== null && sim.t >= demoEnd) {
        demoEnd = null;
        running = false;
        toast("Demo complete. Open Results to compare waiting times.");
      }
      refresh();
    } else if (now - lastFrame > 30) {
      draw();
      lastFrame = now;
    }
  }
  requestAnimationFrame(frame);
}

segments("logFilter", "log", "ai");
start(sim, running);
setView("ai");
openPage();
// The road camera page needs the local server.
if (!["file:", "http://127.0.0.1", "http://localhost"].some((x) => location.href.startsWith(x)))
  $("trafficDemoLink").hidden = true;
if (location.protocol === "file:") {
  $("trafficDemoLink").onclick = $("cameraLink").onclick = (event) => {
    const destination = event.currentTarget.id === "trafficDemoLink" ? "tracking.html" : "camera.html";
    event.preventDefault();
    modal(
      "Open Camera lab",
      "<p>Double-click <b>Start Camera Lab.cmd</b> in the project folder. It starts the local vision service. If it’s already running, open the lab below.</p>",
      "Open lab",
      () => {
        location.href = "http://127.0.0.1:5077/" + destination;
      },
    );
  };
}
if (location.hash === "#cameraReplay") {
  try {
    const data = JSON.parse(sessionStorage.getItem("flowPilotCameraRun"));
    if (!data?.external) throw Error("Missing camera run");
    start(new Simulation(data), true);
    setView("ai");
    toast("Camera replay · Compare AI and fixed timing in Results.");
  } catch {
    toast("Camera run unavailable. Open Camera lab to analyse a clip.");
  }
  history.replaceState(null, "", "#simulator");
}
document.fonts.ready.then(draw);
requestAnimationFrame(frame);
