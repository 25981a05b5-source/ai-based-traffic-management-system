# AI Based Traffic Management System

**FlowPilot** is a local prototype for comparing traffic signals at one four-way junction. Only one incoming lane can have green at a time, even when opposite approaches are busy. It combines a statistical arrival forecast with queue-based decision rules. Use it to explore the effects of congestion, blocked lanes, pedestrians, emergency vehicles and manual intervention.

## Four-camera CCTV demonstration

Double-click **Start Tracking Demo.cmd** on Windows. It needs Python 3.10 and downloads the [dependencies](requirements.txt) the first time. Both Windows launchers open [Junction monitoring](http://127.0.0.1:5077/tracking.html). The four tiles play separate, synchronized recordings from fixed cameras at **one junction**.

| Recording | Location | What it shows |
| --- | --- | --- |
| **13 Mar 2024 · East approach** (opens first) | Turner-Fairbank test intersection, McLean, Virginia | Light traffic, one car arriving from the east |
| **15 Mar 2024 · West approach** | Turner-Fairbank test intersection, McLean, Virginia | Light traffic, one car arriving from the west |

Select **Show approach** to jump to the arriving car. The dashboard counts moving and waiting vehicles on each approach. It excludes vehicles inside the junction. A vehicle counts as waiting after about two seconds near the same spot.

The dashboard analyses recorded footage only. It does not control the simulated signals. Both recordings show light traffic at a controlled test site, not the simulated junction in India. Use the simulator to demonstrate heavy traffic. See [the camera guide](docs/CAMERA.md) for source files, synchronization and limits.

![FlowPilot tracking an approaching car in the Virginia recording](docs/cctv-preview.png)

## Camera lab and emergency detection

Select **Custom clips** to analyse one to four local videos. The lab uses OpenCV and YOLOv8n to locate vehicles. A classifier trained with Indian traffic examples distinguishes ordinary vehicles, ambulances, fire engines and police vehicles. It looks at the whole vehicle and separately at the roof, where a siren light bar sits. Two matching samples of the same vehicle trigger simulated priority. The four counters estimate how many vehicles are currently waiting in each camera view.

Choose **View in simulator** after pausing or completing an analysis to compare AI and fixed timing with the same detected events. The signal affects the simulation only. The camera service is optional and the existing offline 3D simulator still runs from its folder.

Read the [Camera lab guide](docs/CAMERA.md) and [training and evaluation notes](models/README.md). The complete pipeline correctly identified 25 of 31 ambulance examples, 11 of 16 fire engine examples and 10 of 17 police examples in the Indian dataset test split using repeated stills. There was one false alert among 12 ordinary examples in that split. In seven clips of ordinary moving traffic it raised one false alert, on a parked red trailer. It judges appearance only. It cannot hear a siren or tell whether the lights are flashing.

## 3D street view

The simulator opens at a stylised **Hanumanthawaka Junction in Visakhapatnam**. The layout follows the supplied photographs and maps. The north and south approaches form the divided Vizag–Srikakulam Highway. Police Quarters Road enters from the east and Mudasarlova Road curves in from the west. A service road skirts a planted island. Its traffic is outside the simulation. Road widths, curves, buildings and vegetation are illustrative. Each approach has one queue counter and one signal. All traffic uses the same road geometry in 2D and 3D.

 Drag to orbit, double-click or use **+** and **−** to zoom, and press the frame icon to reset the camera. With the 3D view focused, arrow keys rotate and **Home** resets. Choose **2D** for the overhead map and **3D** to return without restarting the simulation. Browsers without WebGL use the overhead map automatically.

The road scene is an original illustration. It uses left-hand traffic, Telugu and English shop signs, roadside carts, rooftop water tanks and palms. Only the front of a long queue may fit on screen. The labels show the complete vehicle count for each incoming lane. The controller and event rules are the same in both views.

## Try it in one minute

1. Open [index.html](index.html) in Chrome or Edge. The application runs offline from its folder. No installation or login is required.
2. Click **Run demo** at the top, then **Start demo**. This replaces the current simulation. The drill runs for 120 simulated seconds at double speed and pauses automatically.
3. Watch the single intersection as heavy north–south traffic builds. A pedestrian requests extra time. The east lane closes and an ambulance arrives from the west. An officer later intervenes and hands control back.
4. Open **Results** to compare emergency waits, average waits, queues and pedestrian delay. Open **⋯ → Event log & replay** to inspect signal changes or save a scenario.

The initial morning display starts 129 seconds into the simulation at 1× speed. The green arrow traces the most recent departure, and the signal panel names its route. **Reset** clears inputs and returns to zero. **Step** pauses and advances by one second. The clock stops while a dialog is open, while reviewing results or the event log, and when the page is hidden. Each run is limited to 24 simulated hours. Save a scenario before replacing it or closing the page.

![FlowPilot simulator preview](docs/preview.png)

## What to try next

- Switch between **AI timing** and **Fixed timing** on the same junction map. The highlighted lane has green. The numbers on the map show waiting vehicles. Select **Results** to compare strategies, then expand **More statistics and forecasts** for lane counts, trends and predictions.
- Adjust the traffic slider, or use **⋯ → Traffic by lane** to vary four approaches separately. Try **Busy north and south** and then **Busy north and west**. Existing vehicles stay in the simulation.
- Close or reopen any incoming lane. A closure immediately ends its green and triggers clearance. All vehicles on that lane wait for reopening, including emergency vehicles.
- Dispatch an ambulance, fire engine or police vehicle from any direction. Choose its left, straight or right exit. The adaptive controller gives emergency vehicles first priority. A red arrow marks their route.
- Request a 12-second pedestrian phase or an extended 18-second crossing. All directions stop during the crossing. An officer request cannot cancel a crossing already underway.
- **Officer control** opens four live rows. **Hold** stops a lane and **Allow** returns it to the rotation. **Go next** enables the selected lane and requests its next green. **Stop all** and **Allow all** change the entire junction in one click. Allowed lanes take turns. A stop order can end green early, followed by amber and all-red. Closed lanes stay blocked. An emergency temporarily overrides holds, including **Stop all**, while leaving the officer’s settings intact. A physical lane closure still blocks that approach. **Return to AI** resumes adaptive timing. There is no authentication in this sandbox.

![Officer controls](docs/officer.png)

- Adjust green limits and bus priority in **⋯ → Signal settings**. Applying restarts the same scheduled inputs. **Replay from start** uses the recorded seed and input schedule. **Save scenario** stores those inputs and settings, not a paused session or video.

## Emergency priority

1. Choose **AI timing → Emergency vehicle**, select the type, approach and route, then choose **Dispatch vehicle**. Press Play if paused.
2. Ordinary vehicles are assumed to yield a clear passage beside the queue. The first responder on an open approach gets priority over ordinary traffic, pending pedestrian requests and officer holds. Responders on open approaches are served in order of arrival. A blocked request retains its place until the approach reopens.
3. A conflicting green can end early, including before its normal minimum. The simulator retains 3 seconds of amber and 2 seconds of all-red. A pedestrian crossing already in progress finishes in full. Only one approach can receive green. The route arrow shows intent even while the responder is waiting.
4. The simulation counts the wait until the responder departs the stop line. Afterward, officer settings remain in force or AI timing gives extra priority to delayed queues. The fixed comparison uses its original rotation and queue order.

The example in **Run demo** measures an ambulance wait of **5 seconds under AI timing** and **38 seconds under fixed timing**. These figures depend on synthetic arrivals, the simulated yielding space and the event schedule.

![Emergency route](docs/emergency.png)

## Controller and assumptions

The single-lane presets generate 30% of the earlier paired-direction arrival rates to reflect the lower capacity. This affects generated traffic only. The simulator generates seeded arrivals for morning, evening, school dismissal, weekend, festival, rain and quiet-night scenarios. It can also accept individual simulated arrivals. Both strategies share traffic, pedestrian requests, lane closures and emergency arrivals. The fixed strategy deliberately has no officer or emergency priority. When testing emergency handling this compares complete policies, not timing alone.

A time-of-day kernel regression model learns from seven synthetic reference days, merges completed five-minute bins and adjusts forecasts with recent arrival errors. The controller uses short-term expected demand on each approach. Analytics shows predicted arrivals for three consecutive five-minute windows. Each forecast is checked at the end of its target window. Learning is local to the run. The demand generator and reference profiles share assumptions.

The signal policy scores lanes by queue length, oldest wait, forecast and bus priority. It increases the influence of waiting time during recovery. The controller groups pedestrian requests under sustained demand while preserving the 12 or 18 second protected crossing. The threshold for requesting a switch rises from 44 to 60 seconds when at least 12 vehicles are queued. Minimum greens, emergencies and clearance can add time.

### Average wait target

**1:30** is the adaptive target for the running average across the junction. The four counters show the full queues. The timer rounds up to the next whole second. The controller compares the remaining wait budget against the delay the current queues could accumulate over one rotation of nonempty lanes. At risk, it favours older queues and allows a busy green to run up to its configured limit to reduce time lost to switching.

Officer mode pauses the target while counting actual waiting time. Handing back control keeps that history and restores the target. Fixed timing remains the comparison. A prolonged closure, heavy overload or a backlog from manual control can push the average above 90 seconds. The simulator flags this and preserves the measured wait. Individual vehicles may wait longer than the average.

| Simulation setting | Default |
| --- | --- |
| AI green range | 8–45 s |
| Fixed green | 30 s per lane in north → east → south → west order, skipping closed lanes and allowing requested pedestrian phases |
| Transition | 3 s amber, then 2 s all red |
| Incoming service | One vehicle per tick at most. Assumed gaps are 1 s for bikes, autos and bicycles, 2 s for buses, trucks and fire engines, and 1.2 s otherwise. Rain adds 0.45 s. Fractional time carries over in continuous queues |
| Assumed riders | Car 2, motorbike 1, auto 3, bus 24, truck 1, bicycle 1, ambulance 2, fire engine 3, police 2 |

Each vehicle receives a route on arrival. Synthetic traffic uses a separate seeded draw with 30% left, 40% straight and 30% right, shared by both strategies. Route changes do not affect the arrival sequence. The front of each queue and its curved turning paths are drawn in both views. Vehicles leave the queue at the stop line. Travel beyond it is illustrative. The simulation omits receiving-road congestion, detailed vehicle physics, lane changes and real sensor errors.

The mixed-vehicle service gaps replace the previous 2 s base gap and apply equally to both strategies. They are uncalibrated simulation assumptions. Changing the gaps changes capacity, so compare policies within the same model version.

## Reproducible evaluation

Each row averages **20 runs of 900 simulated seconds**, seeds 1–20, from empty roads under the default settings. Each cell lists **adaptive / fixed**. Times are seconds. Maximum queue is the mean of the peak single-lane counts.

| Scenario | Vehicle wait | Maximum queue | Pedestrian wait |
| --- | ---: | ---: | ---: |
| Morning rush | 24.3 / 61.0 | 11.8 / 25.3 | 24.8 / 39.1 |
| Evening rush | 23.9 / 61.4 | 11.8 / 26.3 | 23.8 / 38.4 |
| School dismissal | 49.3 / 78.0 | 28.8 / 46.5 | 30.4 / 41.8 |
| Weekend | 23.2 / 54.1 | 8.4 / 15.9 | 21.2 / 37.7 |
| Festival crowds | 51.0 / 73.5 | 19.8 / 32.1 | 32.6 / 39.8 |
| Heavy rain | 31.0 / 61.7 | 10.5 / 19.4 | 27.8 / 40.4 |
| Quiet night | 6.8 / 43.8 | 2.0 / 4.1 | 10.9 / 36.1 |

A separate check evaluated the running average every second in **847 half-hour runs** across all seven presets at 100% traffic, seeds 1–120 and 413. The highest adaptive average was **83.7 seconds** during school dismissal. These synthetic tests use the default settings without added incidents or officer intervention. Some seeds were used during tuning. The results do not establish performance on a real road.

Average vehicle wait divides accumulated queued vehicle-seconds by all arrivals, including unfinished trips. Raw snapshots retain completed trips for conservation checks. The dashboard and CSV focus on waiting vehicles. Maximum queue is the largest number still waiting on a single approach after service at any tick. Mean pedestrian wait includes time accrued by pending requests. Journey and emergency times cover completed trips only. Check unfinished trips when comparing results.

## Files and integration

- [Original requirements and discussion](REQUIREMENTS.md)
- [Offline integration guide](docs/INTEGRATION.md) · JSON input, snapshot output and optional Node adapter
- [Guided drill input](examples/commute.json) and [individual arrivals](examples/arrivals.json)
- [Simulation engine](engine.js), [shared junction geometry](junction.js), [3D street renderer](street.js), [overhead renderer](map.js), [dashboard](app.js) and [automated checks](tests/engine.test.js)

For developers with Node.js 22 or later, run the following in the project directory. No npm install is needed.

```sh
node --test tests/engine.test.js tests/tracking.test.js
node tests/benchmark.cjs 900 20
node simulate.cjs examples/commute.json 120
```

## Scope

This is a simulation and offline analysis tool. It sends no commands to traffic lights. All timings are model assumptions. Deployment would require measured local data, calibrated geometry, independent safety validation, authenticated operator controls, tested fallback and integration with the relevant authority. Live CCTV integration, automatic crash detection, live GPS, weather feeds, measured emissions and citywide control remain outside this prototype.

## Footage credits

- **Virginia recordings:** [U.S. DOT Intersection Safety Challenge](https://data.transportation.gov/Roadways-and-Bridges/Intersection-Safety-Challenge-Stage-1B-Training-Da/vq7s-mv3v), Stage 1B. We aligned, resized and converted the videos to WebM.

The included [Three.js library](assets/Three-LICENSE.txt), [Manrope font](assets/Manrope-LICENSE.txt) and [Lucide icons](assets/Lucide-LICENSE.txt) retain their respective licenses.
