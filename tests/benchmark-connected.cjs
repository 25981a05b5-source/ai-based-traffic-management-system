// Two connected junctions: coordinated AI, AI without coordination, and fixed timing.
const { Corridor } = require("../frontend/js/corridor");
const { presets } = require("../frontend/js/engine");
const seconds = Number(process.argv[2] || 900),
  runs = Number(process.argv[3] || 10);
if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400 || !Number.isInteger(runs) || runs < 1)
  throw Error("Invalid duration or runs");
const keys = ["wait", "stops", "exits", "throughput", "peak", "journey", "fullSeconds"];
const table = [];
for (const scenario of Object.keys(presets)) {
  const total = { Coordinated: {}, Separate: {}, Fixed: {} };
  for (let seed = 1; seed <= runs; seed++) {
    const a = new Corridor({ scenario, seed }).run(seconds),
      b = new Corridor({ scenario, seed, coordinate: false }).run(seconds);
    for (const [name, pair] of [["Coordinated", a.ai], ["Separate", b.ai], ["Fixed", a.fixed]]) {
      const m = pair.metrics();
      for (const k of keys) total[name][k] = (total[name][k] || 0) + m[k] / runs;
    }
  }
  for (const [name, m] of Object.entries(total))
    table.push({ scenario, signals: name, ...Object.fromEntries(keys.map((k) => [k, +m[k].toFixed(2)])) });
}
console.log("Mean of " + runs + " seeds per scenario, " + seconds + " seconds per seed");
console.table(table);
