# Traffic signal management simulator

This document tracks the project brief and feature discussion. The aim is to reduce waiting across connected intersections while protecting pedestrians and avoiding excessive waits on quieter roads. The showcase uses only one four-way junction. The original multi-junction proposals below remain for future discussion. See README.md for the current prototype, tested capabilities and remaining limitations.

## Current prototype decisions

- **Road camera** tracks vehicles in one fixed-camera road video. The summary shows moving and waiting counts per lane, vehicle types and the longest observed wait. The video itself is kept outside the repository.
- **Camera lab** accepts up to four prerecorded videos of the single junction, with a user-selectable queue area, per-approach tracking and waiting counts.
- **Indian vehicle training** uses ordinary traffic examples together with ambulances, fire engines and police vehicles. Automatic priority requires two matching samples from the same track. This is a simulation and does not verify dispatch status.
- **Replay and recovery** use the same detected events for AI and fixed timing. The adaptive controller gives older queues extra weight after emergency service. [Camera documentation](docs/CAMERA.md) and [model results](models/README.md) describe the current limitations.

- Use **one four-way junction** with one green approach at a time. Follow the supplied Hanumanthawaka maps with a divided highway, offset side streets and a curved western approach.
- Give **emergency vehicles first priority**. Simulate yielding, maintain amber and all-red transitions, finish active crossings and keep physical closures in effect.
- Display **North, East, South and West waiting counts** and the **junction-wide average wait**. Report **vehicles passed, throughput and maximum queue** for both strategies in Results, the CSV and the side-by-side view, as requirement 08 asks. An earlier decision had removed the vehicles-passed counter.
- Target an average of **1:30 or less** during AI control. Keep the measured value visible during overload and pause the target during officer control.
- Give the officer **all four lane controls together**, including individual holds, releases, next-green requests, stopping all lanes, allowing all lanes to rotate and returning control to AI.
- Support **left turns, straight trips and right turns** from all four directions in both the 3D neighbourhood and overhead view.

## Original simulation brief

| ID | Requirement |
| --- | --- |
| 01 | Simulate one or more connected intersections in software. |
| 02 | Generate traffic or accept simulated density and arrival data for each approach. |
| 03 | Calculate queue lengths and waiting times throughout the run. |
| 04 | Adjust signal timing dynamically within configurable minimum and maximum green times. |
| 05 | Account for pedestrian crossing requests and crossing time. |
| 06 | Compare dynamic control with fixed timing using measurable results. |
| 07 | Let users change traffic volume or block a lane during a run and observe the response. |
| 08 | Show both strategies' queues step by step and report average wait, throughput and maximum queue length. |

### Status

| ID | Status |
| --- | --- |
| 01 | Met with one four-way junction. Connected junctions are not built. |
| 02 | Met. Seven scenarios with random arrivals, or JSON arrivals. |
| 03 | Met. |
| 04 | Met. 8–45 s by default, adjustable in Signal settings. An emergency, closure or officer can end a green early. |
| 05 | Met. 12 s crossings, or 18 s for slower walkers. |
| 06 | Met. Both strategies receive the same arrivals. |
| 07 | Met. |
| 08 | Met. **Side by side** shows both strategies step by step, and Results reports the three measures. |

## Four requested features

### 1. Smart green-light management — under discussion

Analyze vehicles waiting in each lane and decide which single incoming lane receives green and for how long. Reassess as vehicles arrive, queues clear or lanes become blocked.

Proposed decision rules for review

- Check queue length, oldest wait, arrivals, turning direction and available space on the receiving road.
- Serve only one incoming lane at a time. All other directions stay red, including the opposite lane. All four directions stay red during crossings.
- Skip empty approaches when there is no crossing request. Increase priority as a wait grows so a busy road cannot repeatedly crowd out a quiet one.
- Respect green-time limits and required yellow and all-red intervals. Avoid releasing vehicles into a blocked exit.
- After an emergency or manual override, give extra priority to delayed approaches as normal operation resumes. This recovery behavior belongs inside green-light management.

#### Four-way example

Assume straight-through vehicles, clear exits, equal initial waits and no emergency, override or pedestrian request. These are proposed choices for the next green.

| Traffic situation | Proposed response |
| --- | --- |
| North and south are busy, east and west are empty | Give the busier of north and south its own green, then switch to the other after clearance. Skip the empty approaches while demand remains absent. |
| North has 30 vehicles and east has 20 | Serve north first. East crosses its path and must wait for a separate green. |
| North and east have equal queues but east has waited longer | Serve east first. |
| One vehicle on a quiet road has waited a long time | Raise its priority even if the main road still has a queue. |
| The busiest road leads into a full connecting road | Serve an unblocked movement and coordinate with the next junction to clear space. |

The current timing policy and its simulation limits are described in [README.md](README.md).

### 2. Officer override

Allow the officer in charge to take manual control for special situations such as an ambulance, a Chief Minister's convoy or an unexpected incident. Let the officer manage the entire junction, choose permitted lanes, select the next green and return control to the AI.

Proposed safeguards include a visible manual-mode indicator, conflict checks, protected crossing time and a controlled handover. The officer's role in confirming or cancelling automatic emergency requests remains open.

### 3. Automatic emergency priority

The first ambulance, fire engine or police request on an open approach goes before ordinary traffic, pending walks and officer holds. The controller preserves the order of other requests. Vehicles yield space beside the queue. The emergency route appears in red. Officer settings resume after the emergency. Physical closures still apply. The existing crossing phase always finishes.

Coordination across multiple signals and modelling downstream traffic remain future work.

### 4. Pedestrian crossings

Detect simulated pedestrian demand, track waiting time and provide a crossing opportunity. Allow people already crossing to finish before conflicting traffic moves, including during manual and emergency operation.

Proposed refinements include longer clearance for slower walkers and a limit on how long a crossing request can be deferred.

## Comparison and controls

Run fixed and dynamic strategies with identical traffic arrivals, crossing requests and incident schedules. Keep the fixed schedule independent of queue demand. Apply the same safety constraints to both. Record any overrides separately.

| Metric | Proposed calculation |
| --- | --- |
| Average vehicle wait | Total time spent queued by all vehicles that entered the simulation divided by their count, including waits accumulated by unfinished vehicles. |
| Throughput | Vehicles leaving the network during the same observation period, counted once per trip. |
| Maximum queue length | Largest number of vehicles queued on any single approach at any simulation step. Record the approach and time. |

Show the clock, signal states and queues side by side. Apply a volume change or lane closure to both runs at the same simulated time. Report vehicles still waiting at the end so an unfinished queue is visible.

## Suggested additions awaiting approval

- **Connected junctions** — Start with two four-way intersections and a short connecting road. Test whether one signal shifts congestion to the next.
- **Decision explanations** — Show why the controller changed or extended a green, including queue size, wait time and space ahead.
- **Scenario replay** — Save arrivals, lane closures and other events to repeat a test with different settings.
- **Daily learning and prediction** — Learn weekday, weekend, school, office and holiday patterns. Compare forecasts for 5, 10 and 15 minutes ahead with actual arrivals.
- **Signal coordination** — Estimate travel time between junctions and time successive greens for approaching groups of vehicles.
- **Mixed traffic and passenger delay** — Model two-wheelers, autos, cars, buses, trucks and bicycles. Compare estimated passenger waiting time and public transport priority using explicit occupancy assumptions.
- **Additional scenarios** — Test night traffic, school zones, festivals, rain, roadworks, diversions, illegal parking, breakdowns, waterlogging and suspected accidents.
- **Extra reporting** — Track longest waits, pedestrian delay, repeated stops, journey times, emergency response delay, idle time and estimated fuel use and emissions. Add heatmaps and historical reports.

## Longer-term ideas outside the required simulation

- Recreate real road layouts in a digital twin and test alternative timings before deployment.
- Explore live CCTV connections, obstruction detection, camera health checks and field validation on local recordings.
- Explore weather and event data, verified emergency service location feeds and a city-wide operator dashboard.
- Plan for offline fallback, secure controller communication, engineering validation and controlled field trials before any live use.

## Original review order

Review one feature at a time, starting with smart green-light management. Confirm the decision rules before moving to officer override, emergency priority and pedestrian crossings. Review optional additions separately.

