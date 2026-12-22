"use strict";

// Match detections in one sample to the previous one. Hold a fixed anchor so
// slow movement over several samples resets a stop.
function trackSample(sample, previous, nextId) {
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const tracked = sample.objects.map((o) => {
    const [x, y, w, h] = o.box;
    return { ...o, point: [x + w / 2, y + h * 0.9] };
  });
  const pairs = [];
  for (const a of previous?.objects || [])
    for (const b of tracked) {
      const radius = Math.max(18, a.box[2], b.box[2], a.box[3] * 0.6, b.box[3] * 0.6);
      const cost = distance(a.point, b.point) / radius;
      if (cost < 1.25) pairs.push({ a, b, cost });
    }
  const used = new Set();
  for (const { a, b } of pairs.sort((p, q) => p.cost - q.cost)) {
    if (used.has(a) || b.id) continue;
    used.add(a);
    b.id = a.id;
    const tolerance = Math.max(4, Math.min(b.box[2], b.box[3]) * 0.1);
    if (distance(a.anchor, b.point) <= tolerance) {
      b.since = a.since;
      b.anchor = a.anchor;
    }
  }
  for (const o of tracked) {
    o.id ??= nextId();
    o.anchor ??= o.point;
    o.since ??= sample.ms;
    o.stopped = (sample.ms - o.since) / 1000;
    o.waiting = o.stopped >= 2;
  }
  return { ...sample, objects: tracked };
}

function summarize(objects, laneCount) {
  const lanes = Array.from({ length: laneCount }, (_, i) => {
    const here = objects.filter((o) => o.lane === i + 1);
    const waiting = here.filter((o) => o.waiting).length;
    return { moving: here.length - waiting, waiting };
  });
  const types = {};
  for (const o of objects) types[o.label] = (types[o.label] || 0) + 1;
  const queue = objects.filter((o) => o.waiting);
  return {
    lanes,
    types,
    total: objects.length,
    waiting: queue.length,
    longest: Math.max(0, ...queue.map((o) => o.stopped)),
  };
}

if (typeof module !== "undefined") module.exports = { trackSample, summarize };
else monitorRoad();

function monitorRoad() {
  const $ = (id) => document.getElementById(id);
  const icon = (name) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    icons[name] +
    "</svg>";
  document.querySelectorAll("[data-icon]").forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
  const clock = (seconds) =>
    [Math.floor(seconds / 60), Math.floor(seconds) % 60].map((n) => String(n).padStart(2, "0")).join(":");
  const video = $("video"),
    canvas = $("canvas"),
    ctx = canvas.getContext("2d");
  const samples = [];
  let meta,
    rows = [],
    shown = -1,
    wantsPlay = true,
    failed = false;

  function state(text, active = false) {
    if ($("state").textContent !== text) $("state").textContent = text;
    $("state").classList.toggle("active", active);
  }
  function button() {
    $("playback").innerHTML = wantsPlay ? icon("Pause") + "Pause" : icon("Play") + "Play";
    $("playback").disabled = false;
  }
  function fail(text, error) {
    if (failed) return;
    failed = true;
    if (error) console.error(error);
    video.pause();
    state("Unavailable");
    $("message").hidden = false;
    $("message").textContent = text;
    $("playback").textContent = "Unavailable";
    $("playback").disabled = $("restart").disabled = $("seek").disabled = true;
  }

  function stats(sample) {
    const s = summarize(sample.objects, rows.length);
    s.lanes.forEach(({ moving, waiting }, i) => {
      rows[i].children[1].textContent = moving;
      rows[i].children[2].textContent = waiting;
      rows[i].classList.toggle("busy", waiting > 0);
    });
    $("incoming").textContent = s.total;
    $("waiting").textContent = s.waiting;
    $("longest").textContent = clock(s.longest);
    $("types").textContent =
      Object.entries(s.types)
        .sort((a, b) => b[1] - a[1])
        .map(([name, n]) => name + " " + n)
        .join(" · ") || "No vehicles detected.";
  }

  function outline(points, close) {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    if (close) ctx.closePath();
  }
  function draw(time, a, b) {
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    if ($("zones").checked) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#92e6ff";
      ctx.fillStyle = "rgba(63,177,255,.1)";
      outline(meta.road, true);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = "#fff";
      for (const line of meta.dividers) {
        outline(line, false);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (!$("boxes").checked) return;
    const part = b ? Math.max(0, Math.min(1, (time * 1000 - a.ms) / (b.ms - a.ms))) : 0;
    for (const o of a.objects) {
      const next = b?.objects.find((n) => n.id === o.id);
      const [x, y, w, h] = o.box.map((v, i) => (next ? v + (next.box[i] - v) * part : v));
      const color = o.waiting ? "#ffb62b" : "#16c3ff";
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.strokeRect(x, y, w, h);
      if (w < 34) continue;
      const label = o.waiting ? "Waiting " + Math.floor(o.stopped) + "s" : o.label;
      ctx.font = "bold 11px Arial";
      const top = Math.max(0, y - 14);
      ctx.fillStyle = color;
      ctx.fillRect(x, top, ctx.measureText(label).width + 8, 14);
      ctx.fillStyle = "#0f2034";
      ctx.fillText(label, x + 4, top + 11);
    }
  }

  function tick() {
    if (failed) return;
    requestAnimationFrame(tick);
    if (video.seeking || video.readyState < 2) return;
    const time = video.currentTime;
    const i = Math.min(Math.floor(time * meta.rate + 0.001), meta.samples - 1);
    // Build a short lead before playing, and pause if analysis falls behind.
    const lead = Math.min(meta.samples, i + (shown < 0 ? 20 : 2));
    if (samples.length < lead) {
      if (!video.paused) video.pause();
      state("Analysing " + Math.round((100 * samples.length) / meta.samples) + "%");
      if (!samples[i]) return;
      if (shown < 0) return draw(time, samples[i], samples[i + 1]);
    } else if (wantsPlay && video.paused) {
      video.play().catch((error) => {
        if (error.name === "AbortError") return;
        wantsPlay = false;
        button();
      });
    }
    draw(time, samples[i], samples[i + 1]);
    if (shown !== i) stats(samples[i]);
    shown = i;
    $("elapsed").textContent = clock(time);
    if (document.activeElement !== $("seek") || !video.paused) $("seek").value = time;
    if (samples.length >= lead) state(wantsPlay ? "Tracking" : "Paused", wantsPlay);
  }

  async function get(url) {
    const response = await fetch(url);
    if (!response.ok) throw Object.assign(Error(url + " " + response.status), { status: response.status });
    return response.json();
  }
  async function start() {
    try {
      await get("/api/status");
      meta = await get("/api/road");
    } catch (error) {
      return fail(
        error.status === 404
          ? "No road video found. Add one as backend/cctv/reference.mp4, or use Custom clips."
          : "Cannot reach the camera service. Open Start Tracking Demo.cmd and retry.",
        error,
      );
    }
    canvas.width = meta.width;
    canvas.height = meta.height;
    canvas.parentElement.style.aspectRatio = meta.width + "/" + meta.height;
    $("heading").textContent = meta.title;
    $("site").textContent = meta.place;
    $("source").textContent = "Video: " + meta.source;
    $("duration").textContent = clock(meta.duration);
    $("seek").max = meta.duration;
    $("seek").disabled = false;
    rows = Array.from({ length: meta.dividers.length + 1 }, (_, i) => {
      const row = document.createElement("div");
      row.className = "lane";
      row.innerHTML = "<span>Lane " + (i + 1) + "</span><span>—</span><span>—</span>";
      $("rows").append(row);
      return row;
    });
    video.onerror = () => fail("This browser cannot play the road video.", video.error);
    video.loop = true;
    video.src = "assets/cctv/reference.mp4";
    button();
    tick();
    let id = 0;
    try {
      for (let i = 0; i < meta.samples; i++)
        samples.push(trackSample(await get("/api/road/" + i), samples[i - 1], () => ++id));
    } catch (error) {
      fail("Could not analyse the road video.", error);
    }
  }

  $("playback").onclick = () => {
    wantsPlay = !wantsPlay;
    if (!wantsPlay) video.pause();
    button();
  };
  $("restart").onclick = () => {
    video.currentTime = 0;
    wantsPlay = true;
    button();
  };
  $("seek").oninput = () => (video.currentTime = Number($("seek").value));
  $("full").onclick = () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  start();
}
