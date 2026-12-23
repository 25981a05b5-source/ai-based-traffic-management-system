"use strict";
const $ = (id) => document.getElementById(id);
const { Simulation, directions, kindNames, lightFor } = Traffic;
const { Report } = window.Report;
const icon = (name) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
  icons[name] +
  "</svg>";
const clock = (t) =>
  [Math.floor(t / 60), Math.floor(t % 60)].map((x) => String(x).padStart(2, "0")).join(":");
const tell = (text, error = false) => {
  $("notice").textContent = text;
  $("notice").classList.toggle("error", error);
};
const canvas = () => document.createElement("canvas");
const waitFor = (el, event, action) =>
  new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(false), 10000);
    function finish(ok) {
      clearTimeout(timeout);
      el.removeEventListener(event, success);
      el.removeEventListener("error", fail);
      if (ok) resolve();
      else reject(Error("Cannot read this clip. Try a short MP4 or WebM video."));
    }
    function success() {
      finish(true);
    }
    function fail() {
      finish(false);
    }
    el.addEventListener(event, success, { once: true });
    el.addEventListener("error", fail, { once: true });
    action();
  });
let ready = false,
  loading = false, // the browser AI is downloading; clips can already be added
  progress = 0,
  running = false,
  busy = false,
  done = false,
  sim,
  report,
  runId;
const lanes = directions.map((name, d) => {
  const el = $("tile").content.firstElementChild.cloneNode(true);
  const get = (s) => el.querySelector(s);
  get(".road").textContent = name;
  $("cameras").append(el);
  const view = get("canvas"),
    input = get("input");
  const lane = { el, d, get, view, frame: canvas(), media: null, roi: null, ids: new Map(), objects: [] };
  get(".add").onclick = get(".replace").onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    busy = true;
    controls();
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.playsInline = true;
    const url = URL.createObjectURL(file);
    try {
      await waitFor(video, "loadeddata", () => (video.src = url));
      if (!Number.isFinite(video.duration) || video.duration < 1)
        throw Error("Choose a video with at least one second of footage.");
      unload(lane);
      attach(lane, video, file.name, video.duration, url);
      await reset();
      showLoading();
    } catch (err) {
      URL.revokeObjectURL(url);
      tell(err.message, true);
    } finally {
      busy = false;
      controls();
    }
  };
  get(".remove").onclick = async () => {
    unload(lane);
    await reset();
    showLoading();
  };
  let start;
  const coords = (e) => {
    const r = view.getBoundingClientRect();
    return [
      Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * view.width),
      Math.round(Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * view.height),
    ];
  };
  view.onpointerdown = (e) => {
    if (running || busy || sim.t) return;
    view.setPointerCapture(e.pointerId);
    start = coords(e);
  };
  view.onpointermove = (e) => {
    if (!start) return;
    const [x, y] = coords(e);
    const w = Math.abs(x - start[0]),
      h = Math.abs(y - start[1]);
    if (Math.min(w, h) >= 64) lane.roi = [Math.min(x, start[0]), Math.min(y, start[1]), w, h];
    draw(lane);
  };
  view.onpointerup = view.onpointercancel = () => (start = null);
  view.ondblclick = () => {
    if (!running && !busy && !sim.t) {
      lane.roi = null;
      draw(lane);
    }
  };
  return lane;
});
$("services").innerHTML = ["Ambulance", "Flame", "ShieldAlert"]
  .map(
    (name, i) =>
      '<div class="service">' +
      icon(name) +
      kindNames[6 + i] +
      '<span id="kind' +
      (6 + i) +
      '">—</span></div>',
  )
  .join("");
document.querySelectorAll("[data-icon]").forEach((el) => (el.outerHTML = icon(el.dataset.icon)));

function unload(lane) {
  if (lane.url) URL.revokeObjectURL(lane.url);
  Object.assign(lane, { url: null, media: null, roi: null, objects: [], duration: 0 });
  lane.view.hidden = true;
  lane.get(".add").hidden = false;
  lane.get(".replace").hidden = lane.get(".remove").hidden = true;
  lane.get(".source").textContent = "No clip selected";
}
function attach(lane, media, name, duration, url = null) {
  const w = media.videoWidth || media.naturalWidth,
    h = media.videoHeight || media.naturalHeight;
  if (Math.min(w, h) < 48) throw Error("The video is too small for detection.");
  const scale = Math.min(1, 960 / Math.max(w, h));
  lane.frame.width = lane.view.width = Math.round(w * scale);
  lane.frame.height = lane.view.height = Math.round(h * scale);
  Object.assign(lane, { media, name, duration, url });
  lane.view.hidden = false;
  lane.get(".add").hidden = true;
  lane.get(".replace").hidden = lane.get(".remove").hidden = false;
  lane.get(".source").textContent = name;
}
async function capture(lane, t) {
  if (lane.url && Math.abs(lane.media.currentTime - t) > 0.001) {
    await waitFor(lane.media, "seeked", () => (lane.media.currentTime = t));
  }
  const { frame, media } = lane;
  frame.getContext("2d").drawImage(media, 0, 0, frame.width, frame.height);
}
function draw(lane) {
  const { view, frame, objects, roi } = lane,
    ctx = view.getContext("2d");
  ctx.drawImage(frame, 0, 0);
  const size = Math.max(10, Math.round((11 * view.width) / Math.max(1, view.clientWidth)));
  ctx.lineWidth = Math.max(2, size / 8);
  ctx.font = "bold " + size + "px Segoe UI, sans-serif";
  if (roi) {
    ctx.strokeStyle = "#ab94ff";
    ctx.strokeRect(...roi);
  }
  for (const obj of objects) {
    const [x, y, w, h] = obj.box,
      color = obj.emergency ? "#ff485f" : obj.waiting ? "#17daac" : "#76bcff";
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.strokeRect(x, y, w, h);
    if (!obj.emergency && objects.length > 5) continue;
    const text =
      obj.label +
      (obj.emergency
          ? " " + Math.round(obj.score * 100) + "%"
          : obj.waiting
            ? " " + obj.seconds + "s"
            : "");
    const tw = ctx.measureText(text).width + size * 0.7,
      th = size * 1.4;
    const left = Math.max(0, Math.min(x, view.width - tw)),
      top = y > th ? y - th : y;
    ctx.fillRect(left, top, tw, th);
    ctx.fillStyle = "#11182a";
    ctx.fillText(text, left + size * 0.35, top + size);
  }
}
// Without the local server, a worker runs the same models in this browser.
let worker;
const jobs = new Map();
function ask(message, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    jobs.set(id, { resolve, reject });
    worker.postMessage({ ...message, id }, transfer);
  });
}
function showLoading() {
  if (!loading || $("notice").classList.contains("error")) return;
  tell(
    lanes.some((l) => l.media)
      ? "Video added. Analyse unlocks when the AI has loaded: " + progress + "%."
      : "You can add videos now. Loading the AI models: " + progress + "%. The first visit downloads about 42 MB.",
  );
}
async function startBrowserAI() {
  document.querySelector(".trafficDemo").hidden = document.querySelector(".history").hidden = true;
  $("status").textContent = "Loading AI…";
  if (!crossOriginIsolated && isSecureContext && navigator.serviceWorker && !sessionStorage.getItem("isolated")) {
    // Reload once so the page can use several CPU cores.
    sessionStorage.setItem("isolated", "1");
    try {
      await navigator.serviceWorker.register("sw.js");
      await navigator.serviceWorker.ready;
      location.reload();
      return new Promise(() => {});
    } catch {
      // One core still works.
    }
  }
  loading = true;
  showLoading();
  controls();
  worker = new Worker("js/vision-worker.js");
  worker.onmessage = ({ data }) => {
    if (data.progress !== undefined) {
      if (!loading) return;
      progress = data.progress;
      $("status").textContent = "Loading AI " + progress + "%";
      showLoading();
      return;
    }
    const job = jobs.get(data.id);
    jobs.delete(data.id);
    if (data.error) job.reject(Error(data.error));
    else job.resolve(data.result);
  };
  worker.onerror = () => {
    for (const job of jobs.values()) job.reject(Error("The browser could not run the AI models."));
    jobs.clear();
  };
  try {
    await ask({ type: "load" });
  } finally {
    loading = false;
  }
  if (!$("notice").classList.contains("error")) tell("");
}
async function detect(lane, t) {
  await capture(lane, t);
  const [x, y, w, h] = lane.roi || [0, 0, lane.frame.width, lane.frame.height];
  const area = canvas();
  area.width = w;
  area.height = h;
  area.getContext("2d").drawImage(lane.frame, x, y, w, h, 0, 0, w, h);
  const jpeg = await new Promise((resolve) => area.toBlob(resolve, "image/jpeg", 0.92));
  if (worker) {
    // The models learned from JPEG images, so analyse the same encoding as the local server.
    const pen = area.getContext("2d");
    pen.drawImage(await createImageBitmap(jpeg), 0, 0);
    const { data, width, height } = pen.getImageData(0, 0, w, h);
    const image = { data, width, height };
    return place(await ask({ type: "frame", run: runId, lane: lane.d, t, image }, [data.buffer]), x, y);
  }
  const params = new URLSearchParams({ run: runId, t, lane: lane.d, sample: lane.url ? 0 : 1 });
  const response = await fetch("/api/frame?" + params, {
    method: "POST",
    headers: { "X-FlowPilot": "1" },
    body: jpeg,
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error("Analysis interrupted. Reset the run or open the offline simulator.");
  return place(await response.json(), x, y);
}
function place(data, x, y) {
  for (const obj of data.objects) {
    obj.box[0] += x;
    obj.box[1] += y;
  }
  return data;
}
function controls() {
  const locked = running || busy;
  $("run").disabled = !ready || !lanes.some((l) => l.media) || (!running && busy) || done;
  $("run").innerHTML = running ? icon("Pause") + "Pause" : icon("Play") + (sim?.t ? "Resume" : "Analyse");
  $("reset").disabled = locked;

  $("replay").disabled = locked || !sim?.events.length;
  lanes.forEach((l) => l.el.querySelectorAll("button").forEach((b) => (b.disabled = locked || !(ready || loading))));
}
function stats() {
  const n = sim.ai.nodes[0],
    m = sim.ai.metrics(),
    ems = sim.ai.emergencyState();
  const active = lanes.flatMap((l) => l.objects);
  $("overview").hidden = !sim.t || done;
  $("seenNow").textContent = active.length;
  $("queuedNow").textContent = active.filter((o) => o.waiting).length;
  $("matchesNow").textContent = active.filter((o) => o.emergency).length;
  $("clock").textContent = clock(sim.t);
  $("phase").textContent = !sim.t
    ? "Ready"
    : n.phase === "red"
      ? "All red"
      : directions[n.direction] + " " + n.phase;
  $("lights").className = "housing " + (sim.t ? n.phase : "");
  $("timer").textContent = sim.t ? Math.max(n.age, 0) + " s in this phase" : "One green at a time";
  $("reason").textContent = sim.t ? n.reason : "Load a clip to simulate how the signal responds to traffic.";
  $("wait").textContent = sim.ai.entries ? clock(Math.round(m.wait)) : "—";
  $("target").className = m.wait > 90 ? "over" : "";
  $("target").textContent = m.wait > 90 ? "Over 1 min 30 s target" : "Target under 1 min 30 s";
  for (const lane of lanes) lane.get(".dot").className = "dot " + (sim.t ? lightFor(n, lane.d) : "");
  for (let k = 6; k <= 8; k++) {
    const el = $("kind" + k),
      active = lanes.filter((l) => l.objects.some((o) => o.emergency && o.label === kindNames[k]));
    el.textContent = active.map((l) => directions[l.d]).join(", ") || "—";
    el.parentElement.classList.toggle("active", active.length > 0);
  }
  $("priority").textContent = ems
    ? kindNames[ems.v.kind] +
      " from " +
      directions[ems.d] +
      (ems.state === "requested" ? " has first priority." : " is crossing.")
    : n.recover > sim.t
      ? "Recovery gives extra weight to lanes that waited longest."
      : "Three matching samples in a row trigger priority. Appearance cannot confirm an active emergency.";
}

function showMessage(message) {
  const row = document.createElement("li"),
    time = document.createElement("time"),
    text = document.createElement("div"),
    command = document.createElement("strong"),
    reason = document.createElement("span");
  row.className = /green$/.test(message.command)
    ? "green"
    : /amber$/.test(message.command)
      ? "amber"
      : "red";
  time.textContent = clock(message.time);
  command.textContent = message.command;
  reason.textContent = message.reason;
  text.append(command, reason);
  row.append(time, text);
  $("messages").prepend(row);
  $("messages").scrollTop = 0;
  $("nomessages").hidden = true;
  $("raw").hidden = false;
  $("data").textContent = JSON.stringify(message, null, 2);
}
function showSummary() {
  $("headline").textContent = report.headline();
  $("roads").replaceChildren(
    ...report.roads
      .filter((r) => r.used)
      .map((r) => {
        const row = document.createElement("tr");
        const green = r.green === null ? "Not needed" : clock(r.green);
        for (const value of [r.name, r.view, r.waiting, green]) row.insertCell().textContent = value;
        return row;
      }),
  );
  $("summary").hidden = false;
  $("overview").hidden = true;
}

async function reset() {
  busy = true;
  running = done = false;
  sim = new Simulation({ external: true });
  report = new Report();
  $("messages").textContent = "";
  $("nomessages").hidden = false;
  $("raw").hidden = $("summary").hidden = true;
  runId = crypto.randomUUID().replaceAll("-", "");
  controls();
  tell("");
  try {
    for (const lane of lanes) {
      lane.ids.clear();
      lane.objects = [];
      lane.get(".count").textContent = "— waiting";
      if (lane.media) {
        await capture(lane, 0);
        draw(lane);
        lane.get(".source").textContent = lane.name;
      }
    }
  } finally {
    busy = false;
    stats();
    controls();
  }
}
async function step() {
  const t = sim.t,
    input = lanes.filter((l) => l.media && t < l.duration);
  const results = await Promise.all(input.map((l) => detect(l, t)));
  for (const lane of lanes) {
    if (lane.media && t >= lane.duration) {
      lane.objects = [];
      draw(lane);
      lane.get(".count").textContent = "Ended";
      lane.get(".source").textContent = "Clip ended";
    }
  }
  input.forEach((lane, i) => {
    const { objects, events, waiting } = results[i];
    lane.objects = objects;
    report.seen(lane.d, objects.length, waiting);
    lane.get(".count").textContent = waiting + " waiting";
    const alert = objects.find((o) => o.emergency);
    lane.get(".source").textContent = alert
      ? alert.label + " · detected"
      : lane.name;
    draw(lane);
    for (const e of events) {
      const change = { type: e.type, kind: e.kind, j: 0, d: lane.d };
      if (e.upgrade) change.upgrade = lane.ids.get(e.track);
      sim.add(change);
      if (e.type === "ems") report.alert(t + 1, lane.d, e.kind);
      lane.ids.set(e.track, sim.id);
    }
  });
  const node = sim.ai.nodes[0],
    queues = node.q.map((q) => q.length);
  sim.tick();
  const message = report.decide(sim.t, node, queues);
  if (message) showMessage(message);
  stats();
  // After the clips end, let the signal finish serving the roads that were detected.
  const end = Math.max(...lanes.map((l) => l.duration || 0));
  if ((sim.t >= end && (!report.pending(node) || sim.t >= end + 120)) || sim.t >= 86400) {
    done = true;
    running = false;
    showSummary();
    tell(
      "Analysis" +
        " complete. " +
        (sim.events.length
          ? "View the recorded events in the simulator."
          : "No waiting vehicles or confirmed emergency alerts."),
    );
  }
}
async function analyse() {
  if (running) {
    running = false;
    controls();
    return;
  }
  running = busy = true;
  controls();
  try {
    while (running) {
      const start = performance.now();
      await step();
      if (running)
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, 1000 - (performance.now() - start))));
    }
  } catch (err) {
    running = false;
    tell("Analysis paused. " + err.message + " You can also return to Simulator.", true);
  } finally {
    busy = false;
    controls();
    refreshHistory();
  }
}
async function refreshHistory() {
  if (worker) return;
  try {
    const res = await fetch("/api/history");
    if (!res.ok) return;
    const rows = await res.json();
    $("history").textContent = rows.length ? "" : "No previous runs.";
    for (const row of rows) {
      const el = document.createElement("div");
      el.className = "row";
      for (const value of [
        new Date(row.recorded.replace(" ", "T") + "Z").toLocaleString(),
        row.sample ? "Archived stills" : "Video",
        clock(row.seconds),
        "Peak queue " + row.peak,
        row.alerts + " alerts",
      ]) {
        const span = document.createElement("span");
        span.textContent = value;
        el.append(span);
      }
      $("history").append(el);
    }
  } catch {
    $("history").textContent = "History unavailable.";
  }
}
$("replay").onclick = () => {
  try {
    sessionStorage.setItem("flowPilotCameraRun", JSON.stringify(sim.config()));
    location.href = "index.html#cameraReplay";
  } catch {
    tell("Cannot save this run for replay. Try a shorter recording.", true);
  }
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(report.text());
    $("copy").textContent = "Copied";
  } catch {
    $("copy").textContent = "Copy failed";
  }
  setTimeout(() => ($("copy").textContent = "Copy summary"), 2000);
};
$("run").onclick = analyse;
$("reset").onclick = () => reset().catch((err) => tell(err.message, true));
let hosted = false;
async function connect() {
  await reset();
  try {
    if (location.protocol === "file:") throw Error();
    const response = await fetch("/api/status", { signal: AbortSignal.timeout(15000) });
    if (response.status === 404) await startBrowserAI();
    else {
      const state = response.ok ? await response.json() : {};
      if (!state.ready) throw Error();
      hosted = state.hosted;
      if (hosted)
        $("privacy").textContent =
          "Pictures from your clips are sent to this server for analysis and are not saved. Only counts, times and alert totals are saved.";
    }
    ready = true;

    $("status").className = "online";
    $("status").textContent = worker ? "AI ready in this browser" : hosted ? "Server AI ready" : "Local AI ready";
    refreshHistory();
  } catch (error) {
    if (worker) {
      $("status").className = "offline";
      $("status").textContent = "AI unavailable";
      tell("Cannot load the AI models. " + error.message + " Reload the page in Chrome or Edge.", true);
      controls();
      return;
    }
    $("status").className = "offline";
    $("status").textContent = "Offline";
    tell(
      "Open Start Camera Lab.cmd in your project folder to run camera analysis. The simulator also works offline.",
      true,
    );
  }
  controls();
}
connect();
