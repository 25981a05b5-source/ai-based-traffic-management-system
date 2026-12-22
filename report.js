"use strict";
// Turns signal decisions into messages for the signal software and a run summary.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./engine.js"));
  else root.Report = factory(root.Traffic);
})(typeof self === "undefined" ? this : self, function ({ directions, kindNames, lightFor }) {
  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  const clock = (t) => [Math.floor(t / 60), t % 60].map((x) => String(x).padStart(2, "0")).join(":");

  class Report {
    constructor() {
      this.messages = [];
      this.alerts = [];
      this.roads = directions.map((name) => ({ name, used: false, view: 0, waiting: 0, green: null }));
      this.seconds = 0;
    }
    seen(d, view, waiting) {
      const road = this.roads[d];
      road.used = true;
      road.view = Math.max(road.view, view);
      road.waiting = Math.max(road.waiting, waiting);
    }
    alert(t, d, kind) {
      this.alerts.push({ t, d, kind, green: null });
    }
    // `queues` are the controller's queues when it made the decision for second t.
    decide(t, node, queues) {
      const d = node.direction,
        green = node.phase === "green";
      this.seconds = t;
      // Green counts for a road once it has a queue to serve.
      if (green && queues[d]) this.roads[d].green ??= t;
      const first = this.alerts.find((a) => a.green === null);
      if (green) for (const a of this.alerts) if (a.d === d && a.green === null) a.green = t;
      const key = node.phase + d;
      let action;
      if (key !== this.key)
        action = green
          ? "Turn " + directions[d] + " green"
          : node.phase === "amber"
            ? "Turn " + directions[d] + " amber"
            : node.phase === "walk"
              ? "All red for pedestrians"
              : "Turn all roads red";
      else if (green && queues[d] && !this.busy) action = "Keep " + directions[d] + " green";
      this.busy = green && (queues[d] > 0 || (key === this.key && this.busy));
      this.key = key;
      if (!action) return null;
      let reason;
      if (node.phase === "red") reason = "Clearing the junction before the next green";
      else if (first) reason = kindNames[first.kind] + " detected on " + directions[first.d];
      else if (green)
        reason = queues[d]
          ? plural(queues[d], "vehicle") + " waiting on " + directions[d]
          : "No vehicles waiting yet";
      else {
        const other = queues.map((n, i) => (i === d ? 0 : n));
        const most = other.indexOf(Math.max(...other));
        reason = other[most]
          ? plural(other[most], "vehicle") + " waiting on " + directions[most]
          : "Ending this green";
      }
      const message = {
        time: t,
        command: action,
        reason,
        signals: Object.fromEntries(directions.map((name, i) => [name, lightFor(node, i)])),
      };
      this.messages.push(message);
      return message;
    }
    // True while a road that needs green has not had it since its queue or alert appeared.
    pending(node) {
      return (
        this.alerts.some((a) => a.green === null) ||
        this.roads.some((r, d) => r.used && r.green === null && node.q[d].length > 0)
      );
    }
    headline() {
      const a = this.alerts[0];
      if (a) {
        const start = kindNames[a.kind] + " detected on " + directions[a.d] + " at " + clock(a.t) + ". ";
        if (a.green === null) return start + directions[a.d] + " had not turned green when the run ended.";
        return (
          start +
          (a.green === a.t
            ? directions[a.d] + " was already green."
            : directions[a.d] + " turned green " + plural(a.green - a.t, "second") + " later.")
        );
      }
      const used = this.roads.filter((r) => r.used);
      const top = used.reduce((x, r) => (r.waiting > x.waiting ? r : x), { waiting: 0 });
      if (!top.waiting) return "Traffic kept moving. No waiting vehicles, so no road needed priority.";
      return (
        plural(top.waiting, "vehicle") +
        " waiting on " +
        top.name +
        (top.green === null
          ? ". The run ended before its turn."
          : ". The software gave " + top.name + " green at " + clock(top.green) + ".")
      );
    }
    text() {
      return [
        "FlowPilot video analysis",
        this.headline(),
        "",
        ...this.roads
          .filter((r) => r.used)
          .map(
            (r) =>
              r.name +
              ": up to " +
              r.view +
              " in view, " +
              r.waiting +
              " waiting, " +
              (r.green === null ? "green not needed" : "green at " + clock(r.green)),
          ),
        "",
        "Messages to the signal software:",
        ...this.messages.map((m) => clock(m.time) + "  " + m.command + " (" + m.reason + ")"),
        "",
        "The signal is simulated. No physical traffic light is connected.",
      ].join("\n");
    }
  }
  return { Report, clock };
});
