# Offline simulation interface

Use the interface for a lab dashboard or analysis pipeline. The offline simulator has no live controller, camera or emergency-service connection. The optional [Camera lab](CAMERA.md) runs a loopback Flask service to analyse prerecorded frames and create external events. The example JSON files use generated data.

## Tracking monitor

The [road camera](CAMERA.md) calls `GET /api/status` to load the local model, then `GET /api/road` for the video details, road outline and lane dividers. It returns 404 when no video is installed. `GET /api/road/{sample}` returns the time in milliseconds and the vehicles found, each with a lane number. Samples start at zero and advance twice per second. Replays use cached detections and create no simulator events or history entries.

The separate frame API accepts the same-origin `POST /api/track` path. Supply a JPEG, a 32-character lowercase hexadecimal run ID, consecutive sample index `t` starting at zero, and strictly increasing capture time `ms` in milliseconds. Include `X-FlowPilot: 1`. Responses contain the timestamp, current objects and estimated stationary count. This endpoint does not create junction events or store runs. A duplicate of the most recent sample index and timestamp returns the cached result. A monitor run is limited to 24 hours or 172,800 samples.

## Local camera bridge

Run **Start Camera Lab.cmd** and choose **Custom clips**. The browser checks `GET /api/status` and sends one same-origin JPEG per lane per clip second to `POST /api/frame` with the header `X-FlowPilot: 1`. Query parameters include a 32-character lowercase hexadecimal run ID, a lane number 0–3 and an integer second starting at zero. Requests for each lane are consecutive. Retrying the latest second returns its cached result. Boxes, track IDs, waiting counts and newly triggered events go back to the browser. `GET /api/history` summarizes recent analyses.

For playback, the browser stores a simulation configuration in session storage. A late emergency identification includes an optional positive integer `upgrade` in its `ems` event. This refers to the simulator vehicle ID assigned to an earlier arrival. Each controller upgrades its waiting entry or ignores the event if the vehicle has already departed. The camera track number itself is local to an approach and is not a simulator ID.

## Browser workflow

In **⋯ → Event log & replay**, choose **Load JSON** and select [arrivals.json](../examples/arrivals.json). Press Play or Step. Select **Export snapshot** for a JSON summary, **Results → Export CSV** for a report or **Save scenario** for a replayable input file. A snapshot is an output file and cannot be loaded as a scenario.

## Command line

No external packages are required. Run these commands in the project directory with Node.js 22 or later.

```sh
node simulate.cjs examples/arrivals.json 60
node simulate.cjs examples/commute.json 120 --stream
```

The first command prints a final snapshot. The second prints newline-delimited JSON, one record per simulated second, as fast as the process can run. Use a dash for the input filename to read JSON from standard input. Allowed durations are 1 to 86,400 seconds.

## Input schema

A scenario needs a `scenario` string and an `events` array. Available names are `morning`, `evening`, `school`, `weekend`, `festival`, `rain` and `night`. Optional `seed` defaults to 413. Use `external: true` to disable random vehicle and pedestrian arrivals. Otherwise, explicit arrivals supplement the synthetic traffic. Settings are optional. If supplied, set all four fields as in the following example.

```json
{
  "scenario": "morning",
  "seed": 413,
  "external": true,
  "options": { "min": 8, "max": 45, "fixed": 30, "bus": true },
  "events": [
    { "type": "arrival", "t": 0, "j": 0, "d": 3, "kind": 0, "turn": "left" },
    { "type": "walk", "t": 2, "j": 0, "slow": true }
  ]
}
```

Times are nonnegative whole seconds from the start of a scenario. Events take effect at the stated time before the next second of service. Simultaneous events keep input order. The browser accepts files up to 8 MB. The engine accepts up to 100,000 scheduled inputs.

- Junction `j` is always 0 for this single-junction prototype.
- Incoming direction `d` is 0 north, 1 east, 2 south or 3 west.
- Minimum green is 5–30 seconds. Maximum is between the minimum and 90 seconds. Fixed must lie within that range. All three are integers. The boolean `bus` toggles extra bus priority.

| Event type | Additional fields | Behaviour |
| --- | --- | --- |
| arrival | j, d, kind, optional turn | One external arrival. Kinds 0–5 represent car, motorbike, auto, bus, truck and bicycle. |
| ems | j, d, kind, optional turn | Kinds 6–8 represent ambulance, fire engine and police. Adaptive mode prioritizes responders over ordinary queues and officer holds. Physical closures still apply. |
| walk | j, slow | Boolean extended crossing request. |
| officer | j, allowed, optional next | Four booleans for north, east, south and west in order. A true value permits a lane to take its turn. Use four false values to stop all vehicles. The optional next direction must be enabled. |
| manual | j, direction | Adaptive only. For legacy requests, use 0 north, 1 east, 2 south, 3 west or null to hand back. Older paired-axis manual events need a single direction before import. |
| lane | j, d, closed | Boolean closure of the incoming lane. No vehicles pass until it reopens. |
| volume | value | Integer 0–200 for percentage of generated arrivals. |
| inflow | values | Four integers 0–300 giving independent vehicle multipliers in percent for north, east, south and west, in that order. |

Routes accept `left`, `straight` and `right` relative to the driver. Without a route, ordinary traffic gets a seeded turn, while emergency vehicles default to straight. A vehicle arriving from the north turns left to the east or right to the west.

To let the north and south queues take turns, serve south first and then release control, use the following events.

```json
[
  { "type": "officer", "t": 0, "j": 0, "allowed": [true, false, true, false], "next": 2 },
  { "type": "manual", "t": 60, "j": 0, "direction": null }
]
```

## In-process use

```js
const { Simulation } = require("./frontend/js/engine.js");
const session = new Simulation({ scenario: "morning", external: true });
session.add({ type: "arrival", j: 0, d: 3, kind: 0 });
session.tick();
console.log(session.snapshot());
```

Call `add` for an immediate simulated input, `run(n)` for whole seconds or `config()` to retrieve replay inputs. Generate a fresh instance from that configuration to replay. Forecast inputs are synthetic profiles plus previously observed arrivals. The engine never reads future event entries for prediction.

## Output semantics

Every snapshot carries `simulationOnly: true`, elapsed seconds `t`, the scenario name and one simulated adaptive signal with phase, direction, four light states ordered north/east/south/west, elapsed phase seconds, queues ordered north/east/south/west, the current decision explanation and manual request. The junction name is Hanumanthawaka. The emergency field contains the pending or crossing responder with its vehicle, approach and state, or null if none is active. The lights array has at most one green. Interpret direction as the permitted lane only during green. Amber, all-red and walk have no vehicle discharge. The initial signal before the first tick is provisional.

Both `adaptive` and `fixed` contain the same set of metrics. Time fields are seconds. `wait` is accumulated queue time per vehicle, `exits` counts completed trips, `throughput` is completed trips per hour since the start, `peak` is the maximum approach queue, `queued` counts vehicles waiting now and `unfinished` counts vehicles still waiting for service. `ems` is null until an emergency trip finishes. For the remaining definitions see [the project overview](../README.md).


The adaptive signal’s `manual` value is null in AI mode, an object with `allowed` and `next` in officer mode, or the direction number for a legacy request. The metric `waitStatus` is `normal`, `protect` (projected risk), `over` (average above 90 seconds), `officer` (target paused) or `fixed` (baseline). The `wait` value always includes actual queue time.

## Two connected junctions

Set `"junctions": 2` to run junctions A (`j: 0`) and B (`j: 1`), joined by A's east side and B's west side. See [the example](../examples/connected.json).

```sh
node simulate.cjs examples/connected.json 60
```

`arrival` and `ems` events take the usual fields. `turn` is the route at the first junction and `next` is the route at the second, if the vehicle gets there. Outside arrivals cannot start on the connecting road. `volume`, `walk` and `lane` also work. Officer events do not. The snapshot has one entry in `signals` per junction, and `adaptive` and `fixed` cover both junctions. `moving` counts vehicles on the connecting road, and `fullSeconds` is how long either direction was full.
