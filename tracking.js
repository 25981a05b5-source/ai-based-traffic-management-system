"use strict";

// Associate adjacent detections within each camera. IDs are camera-local.
// Hold a fixed anchor so slow movement over several samples resets a stop.
function trackViews(sample, previous, nextId) {
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const views = sample.views.map((objects, i) => {
    const last = previous?.views[i] || [];
    const pairs = [];
    const tracked = objects.map((o) => {
      const [x, y, w, h] = o.box;
      return { ...o, point: [x + w / 2, y + h * 0.9] };
    });
    for (const a of last)
      for (const b of tracked) {
        if ((a.area === "person") !== (b.area === "person")) continue;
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
      if (a.area === b.area && distance(a.anchor, b.point) <= tolerance) {
        b.since = a.since;
        b.anchor = a.anchor;
      }
    }
    for (const o of tracked) {
      o.id ??= nextId();
      o.anchor ??= o.point;
      o.since ??= sample.ms;
      o.stopped = (sample.ms - o.since) / 1000;
      o.waiting = o.area === "inbound" && o.stopped >= 2;
    }
    return tracked;
  });
  return { ...sample, views };
}

function summarize(views) {
  const lanes = views.map((view) => {
    const inbound = view.filter((o) => o.area === "inbound");
    const queue = inbound.filter((o) => o.waiting);
    return {
      moving: inbound.length - queue.length,
      waiting: queue.length,
      longest: Math.max(0, ...queue.map((o) => o.stopped)),
    };
  });
  const all = views.flat();
  return {
    lanes,
    incoming: lanes.reduce((sum, l) => sum + l.moving + l.waiting, 0),
    waiting: lanes.reduce((sum, l) => sum + l.waiting, 0),
    longest: Math.max(...lanes.map((l) => l.longest)),
    crossing: all.some((o) => o.area === "junction"),
    stopped: all.some((o) => o.area === "junction" && o.stopped >= 2),
    pedestrians: all.some((o) => o.area === "person"),
  };
}

if (typeof module !== "undefined") module.exports = { trackViews, summarize };
else monitorJunction();

function monitorJunction() {
  const $ = (id) => document.getElementById(id);
  const icon = (name) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    icons[name] +
    "</svg>";
  document.querySelectorAll("[data-icon]").forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
  const clock = (seconds) =>
    [Math.floor(seconds / 60), Math.floor(seconds) % 60].map((n) => String(n).padStart(2, "0")).join(":");
  const names = ["North", "East", "South", "West"];
  const feeds = names.map((name) => {
    const tile = $("feed").content.firstElementChild.cloneNode(true);
    tile.querySelector("h3").textContent = name;
    const canvas = tile.querySelector("canvas");
    canvas.setAttribute("aria-label", name + " approach CCTV");
    $("grid").append(tile);
    const row = document.createElement("div");
    row.className = "lane";
    row.innerHTML = "<span>" + name + "</span><span>—</span><span>—</span>";
    $("rows").append(row);
    return {
      row,
      tile,
      queued: tile.querySelector(".queued"),
      video: tile.querySelector("video"),
      ctx: canvas.getContext("2d"),
    };
  });
  const videos = feeds.map((f) => f.video);
  let current;
  function state(text, active = false) {
    if ($("state").textContent !== text) $("state").textContent = text;
    $("state").classList.toggle("active", active);
  }
  function button(label, symbol) {
    $("playback").innerHTML = icon(symbol) + label;
    $("playback").disabled = false;
  }
  function stats(sample) {
    const s = summarize(sample.views);
    s.lanes.forEach(({ moving, waiting }, i) => {
      const { row, queued } = feeds[i];
      row.children[1].textContent = moving;
      row.children[2].textContent = waiting;
      row.classList.toggle("busy", !!(moving + waiting));
      queued.textContent = waiting + " waiting";
      queued.classList.toggle("active", waiting > 0);
    });
    $("incoming").textContent = s.incoming;
    $("waiting").textContent = s.waiting;
    $("longest").textContent = clock(s.longest);
    const busy = names.filter((_, i) => s.lanes[i].moving + s.lanes[i].waiting);
    const activity =
      s.waiting
          ? "Vehicles waiting · " + names.filter((_, i) => s.lanes[i].waiting).join(", ")
          : s.incoming
            ? "Approaching from the " + busy.join(" and ").toLowerCase() + "."
            : s.stopped
              ? "Vehicle stopped inside the junction."
              : s.crossing
                ? "Vehicle inside the junction. Excluded from incoming queues."
                : s.pedestrians
                  ? "Pedestrian activity. No vehicles detected on approach."
                  : "No vehicles detected in the monitored areas.";
    if ($("activity").textContent !== activity) $("activity").textContent = activity;
  }

  function drawBox(ctx, o, next, frac) {
    const [x, y, w, h] = o.box.map((v, i) => (next ? v + (next.box[i] - v) * frac : v));
    const color = o.waiting
      ? "#ffb62b"
      : o.area === "inbound"
        ? "#16c3ff"
        : o.area === "junction"
          ? "#27e6a5"
          : "#c89aff";
    const label = o.waiting ? "Waiting " + Math.floor(o.stopped) + "s" : o.label;
    ctx.lineWidth = 3;
    ctx.strokeStyle = color;
    ctx.strokeRect(x, y, w, h);
    ctx.font = "bold 15px Arial";
    const width = ctx.measureText(label).width + 10;
    const left = Math.min(640 - width, x),
      top = y >= 21 ? y - 21 : Math.min(340, y + h + 1);
    ctx.fillStyle = color;
    ctx.fillRect(left, top, width, 20);
    ctx.fillStyle = "#0f2034";
    ctx.fillText(label, left + 5, top + 15);
  }

  function render(s, time, i) {
    const a = s.samples[i],
      b = s.samples[i + 1];
    const frac = b ? Math.max(0, Math.min(1, (time * 1000 - a.ms) / (b.ms - a.ms))) : 0;
    feeds.forEach(({ ctx, video }, d) => {
      const w = video.videoWidth,
        h = video.videoHeight;
      ctx.save();
      ctx.scale(640 / w, 360 / h);
      ctx.drawImage(video, 0, 0);
      if ($("zones").checked) {
        ctx.beginPath();
        for (const [x, y] of s.meta.zones[d]) ctx.lineTo(x, y);
        ctx.closePath();
        ctx.fillStyle = "rgba(63,177,255,.15)";
        ctx.fill();
        ctx.setLineDash([7, 5]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#92e6ff";
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if ($("boxes").checked) {
        for (const o of a.views[d])
          drawBox(
            ctx,
            o,
            b?.views[d].find((t) => t.id === o.id),
            frac,
          );
      }
      ctx.restore();
    });
    if (s.last !== i || s.drawn === undefined) stats(a);
    s.last = i;
    s.drawn = time;
    $("elapsed").textContent = clock(time);
    $("timestamp").textContent = new Date(s.start + time * 1000).toISOString().slice(11, 19);
    if (!s.scrub) $("seek").value = time;
  }
  function hold(s) {
    s.playing = false;
    videos.forEach((v) => v.pause());
  }
  function pause(s) {
    s.wantsPlay = false;
    hold(s);
    state("Paused");
    button("Resume", "Play");
  }
  function fail(s, error) {
    if (s !== current || s.failed) return;
    s.failed = true;
    s.abort.abort();
    hold(s);
    console.error(error);
    state("Unavailable");
    $("message").hidden = false;
    $("message").textContent = "Could not analyse all four cameras. Open Start Tracking Demo.cmd and retry.";
    button("Retry", "RotateCcw");
    $("seek").disabled = true;
  }
  async function get(url, s) {
    const response = await fetch(url, { signal: s.abort.signal });
    if (!response.ok) throw Error("Request failed " + response.status + " " + url);
    return response.json();
  }
  function update(s) {
    if (s !== current || s.failed) return;
    const { duration, fps } = s.meta;
    if (videos.some((v) => v.error)) return fail(s, Error("CCTV media error"));
    if (!s.aligned) {
      if (videos.some((v) => v.readyState < 1)) return;
      videos.forEach((v) => (v.currentTime = s.at));
      s.aligned = true;
    }
    if (videos.some((v) => v.seeking || v.readyState < 2)) return;
    const time = videos[0].currentTime;
    // A single clock drives all overlays and playback controls. Correct drift
    // before drawing any view, including after a slow tab or decoder stall.
    if (videos.some((v) => Math.abs(v.currentTime - time) > 1 / fps)) {
      hold(s);
      videos.slice(1).forEach((v) => (v.currentTime = time));
      return;
    }
    const i = Math.min(Math.floor((Math.floor(time * fps + 0.001) * 2) / fps), duration * 2 - 1);
    if (!s.samples[i] || (!s.samples[i + 1] && i + 1 < duration * 2)) {
      if (s.playing) hold(s);
      state("Analysing feeds…");
      return;
    }
    if (s.drawn === undefined || Math.abs(time - s.drawn) >= 0.04 || videos[0].ended) render(s, time, i);
    if (videos[0].ended || time >= duration) {
      hold(s);
      s.done = true;
      s.wantsPlay = false;
      button("Replay", "RotateCcw");
      state("Replay complete");
      $("elapsed").textContent = clock(duration);
      $("seek").value = duration;
      return;
    }
    if (!s.wantsPlay) {
      state("Paused");
      return;
    }
    if (!s.playing) {
      s.playing = true;
      Promise.all(videos.map((v) => v.play())).catch((err) => {
        if (s === current && s.playing && err.name !== "AbortError") pause(s);
      });
    }
    state("4 feeds synced", true);
  }

  async function analyse(s) {
    let id = 0;
    // Keep detections ahead of playback. A seek creates a separate timeline
    // with fresh associations, so a jump cannot manufacture waiting time.
    for (let i = Math.floor(s.at * 2); i < s.meta.duration * 2 && s === current; i++) {
      const data = await get("/api/cctv/" + s.run + "/" + i, s);
      if (s !== current) return;
      s.samples[i] = trackViews(data, s.samples[i - 1], () => ++id);
    }
  }

  async function openRun(at, play = true) {
    if (current) {
      current.abort.abort();
      hold(current);
      cancelAnimationFrame(current.raf);
    }
    const run = Number($("recording").value);
    const s = (current = { run, abort: new AbortController(), wantsPlay: play, samples: [] });
    $("message").hidden = true;
    state("Aligning feeds…");
    $("seek").disabled = $("playback").disabled = true;
    $("playback").textContent = "Loading";
    $("activity").textContent = "Checking incoming lanes…";
    $("timestamp").textContent = "--:--:--";
    for (const key of ["incoming", "waiting", "longest"]) $(key).textContent = "—";
    for (const { row, ctx, queued } of feeds) {
      ctx.clearRect(0, 0, 640, 360);
      row.classList.remove("busy");
      row.children[1].textContent = row.children[2].textContent = "—";
      queued.textContent = "— waiting";
      queued.classList.remove("active");
    }
    try {
      const [, meta] = await Promise.all([get("/api/status", s), get("/api/cctv/" + run, s)]);
      if (current !== s) return;
      s.meta = meta;
      s.at = Math.min(meta.duration - 1 / meta.fps, Math.floor(at * meta.fps + 0.01) / meta.fps);
      s.start = Date.parse(meta.start + "Z");
      $("run").textContent = "Run " + run;
      $("duration").textContent = clock(meta.duration);
      $("elapsed").textContent = clock(s.at);
      $("seek").max = meta.duration;
      $("seek").step = 1 / meta.fps;
      $("seek").value = s.at;
      $("seek").disabled = false;
      meta.cameras.forEach((cam, d) => {
        const { tile, video } = feeds[d];
        tile.querySelector(".cam").textContent = "CAM " + String(cam.id).padStart(2, "0");
        const path = "assets/cctv/" + cam.file;
        if (video.getAttribute("src") !== path) video.src = path;
      });
      analyse(s).catch((err) => fail(s, err));
      if (play) button("Pause", "Pause");
      else button("Resume", "Play");
      const tick = () => {
        if (current !== s || s.failed) return;
        try {
          if (!s.scrub && (!s.done || s.drawn === undefined)) update(s);
        } catch (error) {
          return fail(s, error);
        }
        s.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (error) {
      fail(s, error);
    }
  }
  const approach = () => ({ 254: 8, 942: 15 })[$("recording").value];
  $("recording").onchange = () => openRun(approach());
  $("jump").onclick = () => openRun(approach() + 1.5);
  $("restart").onclick = () => openRun(0);
  $("playback").onclick = () => {
    if (current.failed || current.done) return openRun(approach());
    if (current.wantsPlay) pause(current);
    else {
      current.wantsPlay = true;
      button("Pause", "Pause");
    }
  };
  $("seek").oninput = () => {
    current.scrub = true;
    hold(current);
    $("elapsed").textContent = clock(Number($("seek").value));
  };
  $("seek").onchange = () => openRun(Number($("seek").value), current.wantsPlay);
  for (const id of ["zones", "boxes"]) $(id).onchange = () => (current.drawn = undefined);
  $("full").onclick = () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && current.playing) pause(current);
  });
  openRun(approach());
}
