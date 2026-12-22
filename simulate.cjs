// Offline, read-only adapter. No signal hardware or network connections.
"use strict";
const fs = require("node:fs");
const { Simulation } = require("./frontend/js/engine");
const { Corridor } = require("./frontend/js/corridor");
try {
  const [, , input, duration = "120", mode] = process.argv;
  const seconds = Number(duration);
  if (!input || !Number.isInteger(seconds) || seconds < 1 || seconds > 86400 || (mode && mode !== "--stream"))
    throw Error("Usage: node simulate.cjs <scenario.json or -> [1-86400 seconds] [--stream]");
  const raw = fs.readFileSync(input === "-" ? 0 : input, "utf8").replace(/^\uFEFF/, "");
  const config = JSON.parse(raw);
  if (typeof config.scenario !== "string" || !Array.isArray(config.events))
    throw Error("Expected a scenario name and events array");
  const sim = config.junctions === 2 ? new Corridor(config) : new Simulation(config);
  if (mode === "--stream") {
    for (let i = 0; i < seconds; i++) {
      sim.tick();
      process.stdout.write(JSON.stringify(sim.snapshot()) + "\n");
    }
  } else {
    sim.run(seconds);
    console.log(JSON.stringify(sim.snapshot(), null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
