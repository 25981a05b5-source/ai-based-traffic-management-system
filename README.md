# AI Based Traffic Management System

**AutoPilot** reads traffic video, works out which vehicles are waiting on each road, and decides which road gets the green light. If it recognises an ambulance, fire engine or police vehicle, that road goes first.

**[Open the live demo](https://25981a05b5-source.github.io/ai-based-traffic-management-system/)** in Chrome or Edge. Nothing to install. Videos you add are analysed in your own browser and never uploaded.

> **Prototype status:** the video analysis and signal decisions run for real on your computer. The signal they change is a simulated one. No physical traffic light is connected yet. See [Connecting a real signal](#connecting-a-real-signal).

## How it works

```mermaid
flowchart TD
    A[Traffic video, one camera per road] -->|1 frame per second| B[Find vehicles: YOLOv8n]
    B --> C[Track each vehicle and check if it has stopped]
    B --> D[Check for ambulance, fire engine or police]
    C -->|arrival event| E[Signal controller]
    D -->|emergency event| E
    E --> F[Green, amber or red for each road]
    F --> G[Vehicles leave and the queue gets shorter]
    G -->|decide again every second| E
```

### Step 1: The camera data

Each road (North, East, South, West) has its own video. Once per second, the page takes one picture from each video and sends it to the vision models. In the live demo they run inside the browser. With the Windows launcher they run on a small server on the same computer. The pictures are not saved.

### Step 2: From picture to vehicles

[The detector](backend/vision/model.py) finds cars, motorbikes, buses, trucks and bicycles. [The tracker](backend/vision/tracker.py) follows each one from second to second and turns what it sees into an event:

| What the camera sees | Event sent |
| --- | --- |
| A vehicle stays in nearly the same place for 2 seconds | `arrival`: one more vehicle is waiting on this road |
| The same vehicle looks like an ambulance, fire engine or police vehicle in 2 pictures in a row, or 3 if the match is weak | `ems`: emergency vehicle on this road |

Each vehicle is reported as waiting only once, so it is not counted again every second. If a waiting vehicle is later recognised as an emergency vehicle, its entry is upgraded.

### Step 3: The message to the signal controller

An event is a small piece of data. This one means "at second 3, an ambulance is on the East road":

```json
{ "t": 3, "type": "ems", "j": 0, "d": 1, "kind": 6 }
```

| Field | Meaning |
| --- | --- |
| `t` | Time in seconds |
| `type` | `arrival` for a waiting vehicle, `ems` for an emergency vehicle |
| `j` | Junction number, always 0 because there is one junction |
| `d` | Road: 0 North, 1 East, 2 South, 3 West |
| `kind` | 0 car, 1 motorbike, 2 auto, 3 bus, 4 truck, 5 bicycle, 6 ambulance, 7 fire engine, 8 police |

The camera cannot tell autos apart yet, so it reports them as another vehicle type.

### Step 4: Choosing which road gets green

[The controller](frontend/js/engine.js) keeps a queue for each road and decides again every second. In normal traffic, each road with waiting vehicles gets a score, and a higher score means a stronger claim to green:

```text
score = vehicles waiting
      + 0.17 × seconds the first vehicle has waited
      + 0.8  × vehicles expected in the next few seconds
      + 1.8  × buses near the front
```

Waiting time counts more (0.42 instead of 0.17) just after an emergency, or when the average wait is heading past 90 seconds. A road whose first vehicle has waited 55 seconds or more is ranked by waiting time, so quiet roads are not forgotten.

Green time follows the queue, from 8 to 45 seconds. When only one or two vehicles are left, they go before the signal moves on. For example, one car arrives on North, then 10 cars wait on East, 5 on South and 7 on West. The order is North, East, West, South. All roads are clear after 50 seconds, against 114 seconds with fixed 30-second greens.

**The simulator opens with a version of this example.** North's single car came first and East's 10 cars are waiting at the start. South and West then fill slowly, one car at a time, over the first 20 seconds. It also turns on an optional rule with a 1-minute target for the average wait:

1. The two longest queues go first: East with 10 cars, then West with 7.
2. The controller estimates the average wait if the earliest arrival goes next. It is about 16 seconds, so North's single car goes. If the estimate were over 1 minute, the longest queue would go instead.
3. North's light changes soon after its car has passed. With this rule, a road that has cleared keeps green for 5 seconds instead of 8. Amber and all red still run in full.
4. South goes last, with 5 cars.

All cars pass in 47 seconds with an average wait of 15 seconds. Fixed timing takes 114 seconds, with 62. The other traffic patterns and the benchmark don't use this rule.

Some requests come before the score, in this order:

1. **Emergency vehicle.** Its road is next.
2. **Pedestrian who has waited too long.** All roads stop for a protected crossing.
3. **Traffic officer.** The officer chooses which roads may go.
4. **Normal traffic**, using the score above.

A crossing that has already started always finishes, even for an ambulance.

### Step 5: Changing the light safely

The controller never jumps straight from one green to another. Only one road has green at a time.

```text
green (8 to 45 s)  →  amber (3 s)  →  all red (2 s)  →  green for the next road
```

An emergency can end a green before 8 seconds, but amber and all red always run in full.

### Step 6: Letting the vehicles go

While a road is green, vehicles leave its queue one by one, about 1 to 2 seconds apart depending on size. In the simulator the queue then gets shorter and the controller decides again.

## A real example, second by second

[This input](examples/camera-ambulance.json) uses the same messages the camera sends. Cars are waiting on North, then an ambulance is detected on East.

| Second | Light | What happens |
| ---: | --- | --- |
| 0 | 🟢 North | North has the longest queue |
| 3 | 🟡 North | Ambulance detected on East, so North starts to stop |
| 6 | 🔴 All roads | The junction clears |
| 8 | 🟢 East | The ambulance goes first, **5 seconds after it was detected** |
| 16 | 🟡 East | East has had its 8 seconds, and North has waited longest |
| 21 | 🟢 North | North gets its turn back |

Run it yourself with [Node.js](https://nodejs.org) 22 or later:

```sh
node simulate.cjs examples/camera-ambulance.json 25 --stream
```

Every line of the output is the signal state after one more second. This is the line where the ambulance gets green, shortened:

```json
{ "t": 9, "signals": [{ "phase": "green", "lights": ["red", "green", "red", "red"],
  "queues": [2, 1, 0, 0], "reason": "Ambulance priority · East lane." }] }
```

`lights` and `queues` are in the order North, East, South, West.

## Try it with video

1. Open the [live demo](https://25981a05b5-source.github.io/ai-based-traffic-management-system/). The first visit downloads about 42 MB. You can add videos while it loads; **Analyse** unlocks when the AI is ready.
2. Or run it faster on Windows: double-click **Start Camera Lab.cmd**, then choose **Custom clips**. It needs Python 3.10 and downloads the [dependencies](backend/requirements.txt) the first time.
3. Add one video for each road you want to test. Use a fixed camera facing the queue.
4. Drag a box around the queue in each video, then choose **Analyse**.
5. Watch **Sent to signal software**. It lists each command, such as "Turn East green", with the reason. **Latest message data** shows the exact message.
6. When the clips end, the signal finishes serving the roads with waiting vehicles. A **Summary** then shows what was detected and when each road got green. **Copy summary** copies it as text.
7. Choose **View in simulator** to replay the same traffic and compare AI timing with fixed timing.

A recorded video cannot react to the light, so its vehicles do not move when the signal turns green. The simulator shows that part.

### Run it live with a database

Double-click **Start Live.cmd** to read webcams, IP cameras, video files or counts from other software, for up to four roads at once. It recommends a signal from the queues it measures and saves every reading and command in an SQLite database. It runs on your computer only, and it does not control a physical signal. To host the whole project online, see [the Railway guide](docs/RAILWAY.md). See [the live guide](docs/LIVE.md) for data sources, the database tables and the rules.

The separate **Road camera** page (**Start Tracking Demo.cmd**) only counts vehicles in each lane of one video. It does not send events to the signal. Its video is not included in this repository. See [the camera guide](docs/CAMERA.md) to add your own.

To try the simulator alone, open [index.html](frontend/index.html) in Chrome or Edge. It needs no installation. See [the simulator guide](docs/SIMULATOR.md).

## Connecting a real signal

This part is not built. The controller already produces what a signal would need every second: one light state per road, in `signals[0].lights`. A real installation would also need:

- **Live cameras** in place of recorded videos.
- **An adapter** that passes the light states to the junction's signal controller, using that controller's approved interface.
- **Independent safety hardware** that blocks conflicting greens and falls back to fixed timing if the software, camera or network fails.
- **Field testing and approval** from the traffic authority.

[The integration guide](docs/INTEGRATION.md) lists every input and output.

## Results

### Waiting time and throughput

Each row averages **20 runs of 900 simulated seconds**, seeds 1–20, from empty roads under the default settings. Each cell lists **adaptive / fixed**. Times are seconds and throughput is vehicles per hour. Maximum queue is the mean of the peak single-lane counts.

| Scenario | Vehicle wait | Throughput | Maximum queue | Pedestrian wait |
| --- | ---: | ---: | ---: | ---: |
| Morning rush | 22.7 / 61.0 | 1172 / 1102 | 11.4 / 25.3 | 23.1 / 39.1 |
| Evening rush | 22.9 / 61.4 | 1212 / 1151 | 11.0 / 26.3 | 23.8 / 38.4 |
| School dismissal | 45.3 / 78.0 | 1409 / 1296 | 27.5 / 46.5 | 30.0 / 41.8 |
| Weekend | 22.6 / 54.1 | 1058 / 1010 | 8.4 / 15.9 | 21.1 / 37.7 |
| Festival crowds | 46.0 / 73.5 | 1589 / 1536 | 18.5 / 32.1 | 32.7 / 39.8 |
| Heavy rain | 28.2 / 61.7 | 1100 / 1057 | 10.8 / 19.4 | 25.9 / 40.4 |
| Quiet night | 6.8 / 43.8 | 183 / 174 | 2.0 / 4.1 | 10.9 / 36.1 |

A separate check evaluated the running average every second in **847 half-hour runs** across all seven presets at 100% traffic, seeds 1–120 and 413. The highest adaptive average was **85.6 seconds** during school dismissal. These synthetic tests use the default settings without added incidents or officer intervention. Some seeds were used during tuning. The results do not establish performance on a real road.

Average vehicle wait divides accumulated queued vehicle-seconds by all arrivals, including unfinished trips. Throughput is the number of vehicles that crossed, divided by the elapsed time. Both strategies receive the same arrivals, so throughput differs less than waiting time unless a road is overloaded. Maximum queue is the largest number waiting on a single approach at the end of any step, the same moment the page shows. Results and the CSV include all of these for both strategies. Mean pedestrian wait includes time accrued by pending requests. Journey and emergency times cover completed trips only. Check unfinished trips when comparing results.

### Two connected junctions

Open **Two junctions** in the simulator to watch two four-way junctions, A and B, joined by one road. Vehicles that leave one junction towards the other arrive there 15 seconds later. Each signal:

- sees vehicles up to 5 seconds away on the connecting road and counts them when choosing the next green
- stops sending vehicles into the connecting road when it is full (25 in each direction), and serves a lane with a clear exit instead
- gives an ambulance priority at both junctions

The averages below use the same method as above (`node tests/benchmark-connected.cjs 900 20`). Each vehicle counts once, and its wait includes both junctions.

| Scenario | Average wait, AI / fixed | Throughput, AI / fixed |
| --- | ---: | ---: |
| Morning rush | 26.7 / 73.6 | 1439 / 1350 |
| Evening rush | 28.1 / 76.8 | 1513 / 1407 |
| School dismissal | 63.1 / 93.2 | 2210 / 2076 |
| Weekend | 29.0 / 68.8 | 1533 / 1455 |
| Festival crowds | 52.0 / 84.6 | 2205 / 2103 |
| Heavy rain | 32.5 / 75.5 | 1498 / 1405 |
| Quiet night | 9.1 / 55.5 | 247 / 232 |

**Almost all of this gain comes from adaptive timing at each junction.** Seeing approaching vehicles changed the average wait by less than 1 second in every scenario, sometimes for the worse. There is no planned green wave. Both strategies hold traffic when the connecting road is full. Distances, travel time and road capacity are assumptions.

### Recognising emergency vehicles

The complete pipeline correctly identified 24 of 31 ambulance examples, 11 of 16 fire engine examples and 9 of 17 police examples in the Indian dataset test split using repeated stills. There was one false alert among 12 ordinary examples in that split. In a 26-second Delhi traffic clip kept out of training, false alerts fell from four to none after goods trucks were added to training and the checks were made stricter. That clip was also used to choose the settings, so new footage may still show mistakes. It judges appearance only. It cannot hear a siren or tell whether the lights are flashing. See the [training and evaluation notes](models/README.md).

## Project files

- [Frontend](frontend/) contains the HTML pages, [JavaScript](frontend/js/), [styles](frontend/css/) and [browser assets](frontend/assets/).
- [Backend](backend/) contains the Flask server, [Python vision code](backend/vision/), [dependencies](backend/requirements.txt) and [road camera configuration](backend/cctv/).
- [Models](models/) holds the weights shared by both versions. [Tests](tests/) and [example scenarios](examples/) run from the project root.

The Windows launchers and offline simulator shortcut stay in the project root. To start the local server manually, use Python 3.10 from the project root.

```sh
python -m pip install -r backend/requirements.txt
python -m backend.server --open
```

| File | Job |
| --- | --- |
| [camera.js](frontend/js/camera.js) | Takes pictures from the videos and passes events to the controller |
| [server.py](backend/server.py) | Local server that runs the detection |
| [live.py](backend/live.py), [live.js](frontend/js/live.js) | Live cameras, signal choice and SQLite database |
| [vision/model.py](backend/vision/model.py) | Finds vehicles and recognises emergency vehicles |
| [vision/tracker.py](backend/vision/tracker.py) | Follows vehicles and creates events |
| [vision-core.js](frontend/js/vision-core.js), [vision-worker.js](frontend/js/vision-worker.js) | The same detection and tracking inside the browser |
| [engine.js](frontend/js/engine.js) | Keeps the queues and decides the signal |
| [report.js](frontend/js/report.js) | Writes the signal messages and the summary |
| [app.js](frontend/js/app.js), [street.js](frontend/js/street.js), [map.js](frontend/js/map.js), [junction.js](frontend/js/junction.js) | Simulator screen, in 3D and 2D |
| [tracking.js](frontend/js/tracking.js), [vision/road.py](backend/vision/road.py) | Road camera page |

More detail: [original requirements](REQUIREMENTS.md), [live guide](docs/LIVE.md), [camera guide](docs/CAMERA.md), [simulator guide](docs/SIMULATOR.md), [integration guide](docs/INTEGRATION.md).

Run the checks after the launcher has installed the dependencies:

```powershell
& "$env:LOCALAPPDATA\FlowPilotLab\runtime\Scripts\python.exe" -m unittest discover -s tests -p "test_*.py"
node --test tests/engine.test.js tests/tracking.test.js tests/report.test.js tests/vision.test.js tests/corridor.test.js tests/story.test.js
node tests/benchmark.cjs 900 20
```

## Team

**Team Paradox**: Abhishek, Bhuvan, Dheeraj Sri Sai Ram and Hanshika

## Scope

This is a simulation and offline analysis tool. It sends no commands to traffic lights. All timings are model assumptions. Deployment would require measured local data, calibrated geometry, independent safety validation, authenticated operator controls, tested fallback and integration with the relevant authority. Live CCTV integration, automatic crash detection, live GPS, weather feeds, measured emissions and citywide control remain outside this prototype.

The included [Three.js library](frontend/assets/Three-LICENSE.txt), [ONNX Runtime Web](frontend/assets/ort/LICENSE.txt), [Manrope font](frontend/assets/Manrope-LICENSE.txt) and [Lucide icons](frontend/assets/Lucide-LICENSE.txt) retain their respective licenses.
