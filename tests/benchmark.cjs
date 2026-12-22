// Independent repeated scenario runs. No traffic data is read from outside the process.
const { Simulation, presets } = require("../frontend/js/engine");
const seconds = Number(process.argv[2] || 900);
const runs = Number(process.argv[3] || 10);
if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400 || !Number.isInteger(runs) || runs < 1)
  throw Error("Invalid duration or runs");
const table = [];
for (const scenario of Object.keys(presets)) {
  const totals = [{}, {}];
  for (let seed = 1; seed <= runs; seed++) {
    const sim = new Simulation({ scenario, seed }).run(seconds);
    sim.networks.forEach((n, i) => {
      const m = n.metrics();
      for (const key of ["wait", "peak", "ped", "exits", "throughput"])
        totals[i][key] = (totals[i][key] || 0) + m[key] / runs;
    });
  }
  const row = { scenario };
  for (const key of Object.keys(totals[0])) {
    row["AI " + key] = +totals[0][key].toFixed(1);
    row["Fixed " + key] = +totals[1][key].toFixed(1);
  }
  table.push(row);
}
console.log("Mean of " + runs + " seeds per scenario, " + seconds + " seconds per seed");
console.table(table);
