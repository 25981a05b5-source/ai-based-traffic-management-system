/* Schematic plan view. Geometry is illustrative; counts come from the queue model. */
(function (root) {
  "use strict";
  const W = 840,
    H = 460;
  const palette = [
    "#f8fbff",
    "#9cb8ef",
    "#ffce60",
    "#ea7762",
    "#f5f8fd",
    "#8987e3",
    "#53c8bb",
    "#dee6f4",
    "#5095f8",
  ];
  function box(c, x, y, w, h, fill, r = 0) {
    c.fillStyle = fill;
    if (!r) {
      c.fillRect(x, y, w, h);
      return;
    }
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  function dot(c, x, y, r, fill) {
    c.fillStyle = fill;
    c.beginPath();
    c.arc(x, y, r, 0, 2 * Math.PI);
    c.fill();
  }
  function line(c, x, y, u, v, stroke, width = 1, dash = []) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.setLineDash(dash);
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(u, v);
    c.stroke();
    c.setLineDash([]);
  }
  function tree(c, x, y, size = 11) {
    const leaves = [
      ["#78ad8e", "#9bcc9f"],
      ["#66a689", "#89c5a3"],
      ["#86b68a", "#a8d19d"],
    ][Math.floor(Math.abs(x * y)) % 3];
    dot(c, x + 2, y + 4, size + 1, "#3b625023");
    dot(c, x, y, size, leaves[0]);
    dot(c, x - 1.8, y - 2, size * 0.85, leaves[1]);
    dot(c, x - 4, y - 4, size * 0.43, "#ffffff18");
  }
  function roof(c, x, y, w, h, tone = 0) {
    box(c, x + 7, y + 9, w, h, "#afbdc955", 4);
    box(c, x + 2, y + 5, w, h, "#bac6d2", 3);
    box(c, x, y, w, h, "#fdfefe", 3);
    box(c, x + 3, y + 3, w - 6, h - 6, "#d6dfe7", 2);
    box(c, x + 4, y + 5, w - 8, h - 9, tone ? "#e8edf1" : "#f1f5f8", 2);
    for (let i = 0; i < Math.floor(w / 44); i++) {
      box(c, x + 10 + i * 15, y + 12, 11, 9, "#c0cdd6", 1);
      box(c, x + 9 + i * 15, y + 10, 11, 9, "#f9fbfc", 1);
      dot(c, x + 14.5 + i * 15, y + 14, 3, "#cdd7de");
    }
    if (w > 82 && h > 46) {
      box(c, x + w - 32, y + h - 23, 21, 13, "#d4dfe8", 2);
      for (let i = 0; i < 3; i++)
        line(c, x + w - 29, y + h - 20 + 3 * i, x + w - 14, y + h - 20 + 3 * i, "#b1c2d1");
    }
  }
  const J = Junction,
    unit = 6.32;
  function orient(c) {
    c.translate(W / 2, H / 2);
    c.scale(unit, unit);
    c.rotate(0.175);
  }
  function scenery() {
    const surface = document.createElement("canvas");
    surface.width = W * 2;
    surface.height = H * 2;
    const c = surface.getContext("2d");
    c.scale(2, 2);
    orient(c);
    c.drawImage(J.ground(), -J.span / 2, -J.span / 2, J.span, J.span);
    c.scale(1 / unit, 1 / unit);
    function canopy(x, z, r) {
      tree(c, x * unit, z * unit, r * unit);
    }
    for (let i = 0; i < 6; i++) {
      const x = 18.6 + i * 13;
      const z = J.point(1, x, -12).z;
      roof(c, (x - 6) * unit, (z - 10) * unit, 11.65 * unit, 10 * unit, i % 2);
      roof(c, (x - 6) * unit, (z - 24) * unit, 11.5 * unit, 11 * unit, 1);
      canopy(x + 2, z + 1.6, 1.57);
      c.save();
      c.translate((-23 - i * 13) * unit, (24.6 - i * 5.5) * unit);
      c.rotate(-0.38);
      roof(c, -5.92 * unit, 0, 11.85 * unit, 10 * unit, i % 2);
      roof(c, -5.8 * unit, 12 * unit, 11.6 * unit, 10 * unit);
      c.restore();
    }
    for (let i = 0; i < 154; i++) {
      const x = 12.8 + ((i * 21.67) % 60),
        z = J.point(1, x).z + 11 + ((i * 13.37 + i * i * 0.71) % 29);
      canopy(x, z, 2 + (i % 5) / 3);
      canopy(-x, J.point(3, x).z - 11 - ((i * 7.3 + i * i * 0.38) % 34), 2 + (i % 6) / 4);
    }
    for (const d of [0, 2])
      for (let s = 16; s < 70; s += 2.6) {
        const p = J.point(d, s);
        dot(c, p.x * unit, p.z * unit, 4.6, "#52833d");
        dot(c, p.x * unit - 1, p.z * unit - 1, 3.8, "#8eae56");
      }
    return surface;
  }
  function vehicle(c, v, x, y) {
    const k = v.kind;
    const color =
      k === 3
        ? "#f7b54f"
        : k === 4
          ? "#b3c1d1"
          : k === 2
            ? "#ffd45f"
            : k >= 6
              ? "#fff"
              : palette[(v.id * 13) % palette.length];
    if (k === 1 || k === 5) {
      box(c, x - 7, y - 2.5, 14, 5, "#202d3d", 2);
      box(c, x - 5, y - 3.2, 10, 6.4, color, 3);
      dot(c, x + 1, y, 2.4, "#eef2fc");
      return;
    }
    const w = k === 3 ? 30 : k === 4 ? 27 : k === 2 ? 15 : k >= 6 ? 24 : 21,
      h = k === 2 ? 11 : k >= 3 ? 14 : 12;
    x -= w / 2;
    y -= h / 2;
    box(c, x + 1.7, y + 1.7, w, h, "#151e2d99", 3);
    box(c, x, y, w, h, color, 3);
    box(c, x + w - 7, y + 1.25, 4, h - 2.5, "#384c66", 1.5);
    box(c, x + 2, y + 1.5, 3, h - 3, "#51647b", 1.2);
    box(c, x + 6, y + 1, w - 14, 1.5, "#50617a", 0.5);
    box(c, x + 6, y + h - 2.5, w - 14, 1.5, "#50617a", 0.5);
    box(c, x + 6, y + 3, w - 14, h - 6, "#ffffff47", 1);
    for (const off of [1, h - 3]) {
      box(c, x, y + off, 2, 2, "#fb6468");
      box(c, x + w - 2, y + off, 1.6, 2, "#fff6d7");
    }
    if (k >= 6) {
      box(c, x + 6, y + 6, 8, 2, k === 8 ? "#3468ff" : "#ed3048");
      box(c, x + 9, y + 3, 2, 8, k === 8 ? "#3468ff" : "#ed3048");
      box(c, x + 14, y + 1, 2, h - 2, "#fe3c54");
    }
  }
  class Plan {
    // Compact maps share the scenery and use larger labels.
    constructor(canvas, shared = null) {
      this.canvas = canvas;
      this.compact = Boolean(shared);
      this.back = shared?.back ?? scenery();
    }
    draw(net, frac) {
      const canvas = this.canvas;
      if (!canvas.clientWidth) return;
      const scale = (Math.min(2, window.devicePixelRatio || 1) * canvas.clientWidth) / W;
      if (canvas.width !== Math.round(W * scale) || canvas.height !== Math.round(H * scale)) {
        canvas.width = Math.round(W * scale);
        canvas.height = Math.round(H * scale);
      }
      const c = canvas.getContext("2d");
      c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      c.drawImage(this.back, 0, 0, W, H);
      c.save();
      orient(c);
      const n = net.nodes[0],
        movement = J.focus(net);
      for (let d = 0; d < 4; d++) {
        const state = Traffic.lightFor(n, d);
        if (state === "green") {
          J.strip(c, d, J.lane(d), J.stop, 90, "#21dba84a", 3.23);
          J.across(c, d, J.stop, d % 2 ? 0.3 : 1, J.width(d) - 0.32, "#43ffb4", 0.55);
        }
        if (n.closed[d]) {
          J.across(c, d, J.stop + 0.5, 0.4, J.width(d), "#f6efe3", 1.16);
          for (let o = 0.6; o < J.width(d) - 0.7; o += 1.55)
            J.across(c, d, J.stop + 0.5, o, o + 0.79, "#fc7432", 1.16);
        }
        const p = J.point(d, J.stop, J.width(d) + 1.2);
        c.save();
        c.translate(p.x, p.z);
        c.rotate(-0.175);
        box(c, -2.5, -1, 5, 2, "#222939", 0.65);
        ["red", "amber", "green"].forEach((name, i) =>
          dot(c, (i - 1) * 1.51, 0, 0.57, name === state ? ["#ff5468", "#ffb53f", "#37ffb0"][i] : "#536072"),
        );
        c.restore();
      }
      if (movement) J.trace(c, movement.d, movement.turn, movement.rescue);
      J.vehicles(net, frac, (v, p, rescue) => {
        c.save();
        c.translate(p.x, p.z);
        c.rotate(Math.PI / 2 - p.yaw);
        if (rescue) dot(c, 0, 0, 2.7, "#ff374b46");
        const size =
          v.kind === 3
            ? 30
            : v.kind === 4
              ? 27
              : v.kind === 2
                ? 15
                : v.kind >= 6
                  ? 24
                  : v.kind === 0
                    ? 21
                    : 14;
        c.scale(J.lengths[v.kind] / size, v.kind === 1 || v.kind === 5 ? 0.17 : 0.165);
        vehicle(c, v, 0, 0);
        c.restore();
      });
      n.walk.slice(0, 5).forEach((_, i) => dot(c, 9 + i * 0.66, -11.4, 0.37, "#6941ca"));
      n.crossing.slice(0, 6).forEach((_, i) => {
        const x = 8.9 - 17.8 * Math.min(1, (n.age + frac) / n.duration) + (i % 2) * 0.6;
        const z = -10.6 - Math.floor(i / 2) * 0.67;
        dot(c, x, z, 0.48, "#fff");
        dot(c, x, z, 0.35, "#8b49ee");
      });
      c.restore();
      const points = [
        [510, 19],
        [655, 315],
        [168, 386],
        [132, 29],
      ];
      points.forEach(([x, y], d) => {
        const state = Traffic.lightFor(n, d),
          green = state === "green",
          urgent = movement?.rescue && movement.d === d;
        const w = 164;
        c.shadowBlur = 7;
        c.shadowColor = "#12325443";
        if (urgent) box(c, x - 3, y - 3, w + 6, 56, "#ff4459", 12);
        box(c, x, y, w, 50, green ? "#067958" : "#fff", 10);
        c.shadowBlur = 0;
        if (this.compact) {
          dot(c, x + 18, y + 25, 7, green ? "#47eaa1" : state === "amber" ? "#f1a731" : "#ed4357");
          c.fillStyle = green ? "white" : "#29334b";
          c.font = "bold 24px Manrope, sans-serif";
          c.textAlign = "left";
          c.fillText(Traffic.directions[d], x + 34, y + 33);
          c.font = "bold 28px Manrope, sans-serif";
          c.textAlign = "right";
          c.fillText(String(n.q[d].length), x + w - 10, y + 35);
          return;
        }
        dot(c, x + 16, y + 16, 4, green ? "#47eaa1" : state === "amber" ? "#f1a731" : "#ed4357");
        c.font = "bold 14px Manrope, sans-serif";
        c.textAlign = "left";
        c.fillStyle = green ? "white" : "#29334b";
        c.fillText(Traffic.directions[d], x + 26, y + 21);
        box(c, x + 118, y + 5, 36, 21, green ? "#fff" : "#efedf9", 6);
        c.fillStyle = green ? "#067958" : "#493993";
        c.textAlign = "center";
        c.fillText(String(n.q[d].length), x + 136, y + 21, 32);
        c.font = "bold 12px Manrope, sans-serif";
        c.textAlign = "left";
        c.fillStyle = green ? "#e3fbf1" : "#53617b";
        c.fillText(J.names[d], x + 12, y + 40, w - 20);
      });
    }
  }
  root.Plan = Plan;
})(globalThis);
