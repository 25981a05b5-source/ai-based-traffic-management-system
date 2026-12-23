"use strict";
const $ = (id) => document.getElementById(id);
const roadNames = ["North", "East", "South", "West"];
document.querySelectorAll("[data-icon]").forEach((el) => {
  el.outerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    icons[el.dataset.icon] +
    "</svg>";
});
function make(tag, text, name) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (name) el.className = name;
  return el;
}
function tell(text) {
  $("message").hidden = !text;
  $("message").textContent = text;
}
async function call(path, body) {
  const response = await fetch("/api/live" + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "X-FlowPilot": "1", "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || "The live service had a problem. Try again.");
  return data;
}

const inputs = roadNames.map((name) => {
  const box = make("div", undefined, "source"),
    label = make("label", name + " road"),
    kind = make("select"),
    detail = make("input"),
    file = make("input");
  file.type = "file";
  file.accept = "video/*";
  file.hidden = true;
  file.setAttribute("aria-label", name + " road video");
  kind.id = "kind-" + name;
  label.htmlFor = kind.id;
  detail.hidden = true;
  detail.setAttribute("aria-label", name + " road address or file path");
  for (const [value, text] of [
    ["", "Not used"],
    ["device", "This device's camera"],
    ["clip", "Video from this device"],
    ["0", "Webcam"],
    ["1", "Second webcam"],
    ["stream", "IP camera address"],
    ["path", "Video file path"],
    ["sensor", "Sensor or other software"],
  ])
    kind.append(new Option(text, value));
  kind.onchange = () => {
    const typed = kind.value === "stream" || kind.value === "path";
    detail.hidden = !typed;
    file.hidden = kind.value !== "clip";
    detail.placeholder = kind.value === "stream" ? "rtsp://192.168.1.20/stream" : "C:\\Videos\\north.mp4";
    if (typed) detail.focus();
  };
  box.append(label, kind, detail, file);
  $("sources").append(box);
  const local = () => kind.value === "device" || kind.value === "clip";
  return { name, kind, file, local, value: () => (local() ? "browser" : detail.hidden ? kind.value : detail.value) };
});

// Play a camera or clip here and send one picture a second for analysis.
let senders = [];
async function openLocal({ name, kind, file }) {
  const video = make("video");
  video.muted = video.playsInline = true;
  const sender = { name, video, part: 0, last: 0 };
  if (kind.value === "clip") {
    if (!file.files[0]) throw Error("Choose a video for " + name + " road.");
    video.loop = true;
    video.src = sender.url = URL.createObjectURL(file.files[0]);
  } else {
    if (!navigator.mediaDevices) throw Error("This browser cannot use the camera here.");
    try {
      sender.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 } },
      });
    } catch {
      throw Error("Allow the camera for " + name + " road, or choose another source.");
    }
    video.srcObject = sender.stream;
  }
  senders.push(sender);
  await video.play().catch(() => {
    throw Error("This browser cannot play the video for " + name + " road.");
  });
}
function closeLocal() {
  for (const s of senders) {
    clearTimeout(s.timer);
    s.closed = true;
    s.video.pause();
    s.stream?.getTracks().forEach((track) => track.stop());
    if (s.url) URL.revokeObjectURL(s.url);
  }
  senders = [];
}
async function send(s) {
  const began = Date.now(),
    { videoWidth: w, videoHeight: h, currentTime } = s.video;
  try {
    if (currentTime < s.last) s.part++; // the clip started again
    s.last = currentTime;
    const size = Math.min(1, 768 / Math.max(w, h)),
      canvas = make("canvas");
    canvas.width = Math.round(w * size);
    canvas.height = Math.round(h * size);
    canvas.getContext("2d").drawImage(s.video, 0, 0, canvas.width, canvas.height);
    const body = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    await fetch("/api/live/frame?road=" + s.name + "&part=" + s.part, {
      method: "POST",
      headers: { "X-FlowPilot": "1" },
      body,
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    console.warn("Picture not sent", error);
  }
  if (!s.closed) s.timer = setTimeout(() => send(s), Math.max(50, 1000 - (Date.now() - began)));
}

const cards = {};
function card(road) {
  if (cards[road]) return cards[road];
  const el = make("article", undefined, "card"),
    top = make("div", undefined, "top"),
    source = make("span"),
    view = make("div", undefined, "view"),
    image = make("img"),
    note = make("span"),
    counts = make("div", undefined, "counts"),
    seen = make("strong"),
    waiting = make("strong"),
    alert = make("strong", "", "alert");
  image.alt = road + " road with detected vehicles";
  image.hidden = true;
  top.append(make("h3", road), source);
  view.append(image, note);
  counts.append(seen, waiting, alert);
  el.append(top, view, counts);
  $("roads").append(el);
  return (cards[road] = { el, source, image, note, seen, waiting, alert });
}

let session = null,
  starting = false;
function show(state) {
  if (!state.running && senders.length && !starting) closeLocal();
  if (state.hosted) document.querySelectorAll('option[value="0"],option[value="1"],option[value="path"]').forEach((o) => o.remove());
  $("setup").hidden = state.running;
  $("running").hidden = !state.running;
  $("saved").textContent = state.saved.readings + " readings and " + state.saved.signals + " signal commands";
  if (!state.running) return;
  if (session !== state.session) {
    session = state.session;
    $("roads").replaceChildren();
    for (const name of Object.keys(cards)) delete cards[name];
  }
  $("session").textContent = "Session " + session;
  tell(state.error ? "Live mode had a problem and is retrying: " + state.error : "");
  for (const r of state.roads) {
    const c = card(r.road),
      stale = r.age === null || r.age > 6;
    c.source.textContent = r.source;
    c.source.title = r.source;
    if (r.picture) c.image.src = "/api/live/picture/" + r.road + "?t=" + Date.now();
    c.image.hidden = !r.picture;
    c.note.textContent = r.picture ? "" : r.status + (r.status === "Live" ? ": counts only" : "…");
    c.seen.textContent = (r.vehicles ?? "—") + " in view";
    c.waiting.textContent = (r.waiting ?? "—") + " waiting";
    c.alert.textContent = r.emergency || (stale && r.picture ? r.status : "");
  }
  $("states").replaceChildren(
    ...state.roads.map((r) => {
      const row = make("div"),
        light = state.signal.states[r.road];
      row.append(make("span", undefined, "dot " + light), make("span", r.road), make("b", light.toUpperCase()));
      return row;
    }),
  );
  $("reason").textContent = state.signal.reason + " · " + state.signal.seconds + " s";
}
function fill(id, rows, columns) {
  $(id).replaceChildren(
    ...rows.map((row) => {
      const tr = make("tr");
      for (const name of columns) tr.append(make("td", name === "time" ? row.time.slice(11) : (row[name] ?? "—")));
      return tr;
    }),
  );
}
async function refresh() {
  const [state, signals, readings] = await Promise.all([call(""), call("/signals?limit=8"), call("/readings?limit=8")]);
  show(state);
  fill("signals", signals, ["time", "command", "reason"]);
  fill("readings", readings, ["time", "road", "vehicles", "waiting", "emergency"]);
}
async function poll() {
  try {
    await refresh();
  } catch {
    tell("Live cameras need the AutoPilot app on this computer. Open Start Live.cmd, then reload this page.");
    $("start").disabled = true;
    document.querySelector(".links").hidden = true;
    return setTimeout(poll, 5000);
  }
  $("start").disabled = false;
  document.querySelector(".links").hidden = false;
  setTimeout(poll, 1000);
}
$("setup").onsubmit = async (event) => {
  event.preventDefault();
  tell("");
  $("start").disabled = true;
  starting = true;
  try {
    closeLocal();
    for (const input of inputs) if (input.local()) await openLocal(input);
    const state = await call("/start", Object.fromEntries(inputs.map((i) => [i.name, i.value()])));
    senders.forEach(send);
    show(state);
  } catch (error) {
    closeLocal();
    tell(error.message);
  }
  starting = false;
  $("start").disabled = false;
};
$("stop").onclick = async () => {
  $("stop").disabled = true;
  try {
    closeLocal();
    show(await call("/stop", {}));
  } catch (error) {
    tell(error.message);
  }
  $("stop").disabled = false;
};
call("/videos")
  .then((names) => {
    for (const { kind } of inputs) for (const name of names) kind.add(new Option("Video: " + name, name), 1);
  })
  .catch(() => {});
poll();
