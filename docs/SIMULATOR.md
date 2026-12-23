# Simulator guide

How to use the 3D junction, and the assumptions behind it. For how camera data changes the signal, see [the project overview](../README.md).

## 3D street view

The simulator opens at a stylised **Hanumanthawaka Junction in Visakhapatnam**. The layout follows the supplied photographs and maps. The north and south approaches form the divided Vizag–Srikakulam Highway. Police Quarters Road enters from the east and Mudasarlova Road curves in from the west. A service road skirts a planted island. Its traffic is outside the simulation. Road widths, curves, buildings and vegetation are illustrative. Each approach has one queue counter and one signal. All traffic uses the same road geometry in 2D and 3D.

Drag to orbit, double-click or use **+** and **−** to zoom, and press the frame icon to reset the camera. With the 3D view focused, arrow keys rotate and **Home** resets. Choose **2D** for the overhead map and **3D** to return without restarting the simulation. Browsers without WebGL use the overhead map automatically.

The road scene is an original illustration. It uses left-hand traffic, Telugu and English shop signs, roadside carts, rooftop water tanks and palms. Only the front of a long queue may fit on screen. The labels show the complete vehicle count for each incoming lane. The controller and event rules are the same in both views.

## Try it in one minute

1. Open [index.html](../frontend/index.html) in Chrome or Edge. The application runs offline from its folder. No installation or login is required.
2. Click **Run demo** at the top, then **Start demo**. This replaces the current simulation. The drill runs for 120 simulated seconds at double speed and pauses automatically.
3. Watch the single intersection as heavy north–south traffic builds. A pedestrian requests extra time. The east lane closes and an ambulance arrives from the west. An officer later intervenes and hands control back.
4. Open **Results** to compare emergency waits, average waits, queues and pedestrian delay. Open **⋯ → Event log & replay** to inspect signal changes or save a scenario.

The simulator opens with a four-road example: 1 car on North, 10 on East, 5 on South and 7 on West. South and West fill slowly after the start. Captions explain each signal change, and it pauses when all cars have passed. Press **Play** to continue until fixed timing finishes too. Choose **Normal traffic**, or another pattern under **⋯ → Scenario**, for random arrivals. **Normal traffic** starts 129 seconds into the morning rush. The green arrow traces the most recent departure, and the signal panel names its route. **Reset** clears inputs and returns to zero. **Step** pauses and advances by one second. The clock stops while a dialog is open, while reviewing results or the event log, and when the page is hidden. Each run is limited to 24 simulated hours. Save a scenario before replacing it or closing the page.

![AutoPilot simulator preview](preview.png)

## What to try next

- Switch between **AI timing** and **Fixed timing** on the same junction map. Choose **Side by side** to watch both at once with their queues, average wait, vehicles passed, throughput and maximum queue. In that view the signal panel and officer controls follow the AI junction. The highlighted lane has green. The numbers on the map show waiting vehicles. Select **Results** to compare strategies, then expand **More statistics and forecasts** for lane counts, trends and predictions.
- Adjust the traffic slider, or use **⋯ → Traffic by lane** to vary four approaches separately. Try **Busy north and south** and then **Busy north and west**. Existing vehicles stay in the simulation.
- Close or reopen any incoming lane. A closure immediately ends its green and triggers clearance. All vehicles on that lane wait for reopening, including emergency vehicles.
- Dispatch an ambulance, fire engine or police vehicle from any direction. Choose its left, straight or right exit. The adaptive controller gives emergency vehicles first priority. A red arrow marks their route.
- Request a 12-second pedestrian phase or an extended 18-second crossing. All directions stop during the crossing. An officer request cannot cancel a crossing already underway.
- **Officer control** opens four live rows. **Hold** stops a lane and **Allow** returns it to the rotation. **Go next** enables the selected lane and requests its next green. **Stop all** and **Allow all** change the entire junction in one click. Allowed lanes take turns. A stop order can end green early, followed by amber and all-red. Closed lanes stay blocked. An emergency temporarily overrides holds, including **Stop all**, while leaving the officer’s settings intact. A physical lane closure still blocks that approach. **Return to AI** resumes adaptive timing. There is no authentication in this sandbox.

![Officer controls](officer.png)

- Adjust green limits and bus priority in **⋯ → Signal settings**. Applying restarts the same scheduled inputs. **Replay from start** uses the recorded seed and input schedule. **Save scenario** stores those inputs and settings, not a paused session or video.

## Emergency priority

1. Choose **AI timing → Emergency vehicle**, select the type, approach and route, then choose **Dispatch vehicle**. Press Play if paused.
2. Ordinary vehicles are assumed to yield a clear passage beside the queue. The first responder on an open approach gets priority over ordinary traffic, pending pedestrian requests and officer holds. Responders on open approaches are served in order of arrival. A blocked request retains its place until the approach reopens.
3. A conflicting green can end early, including before its normal minimum. The simulator retains 3 seconds of amber and 2 seconds of all-red. A pedestrian crossing already in progress finishes in full. Only one approach can receive green. The route arrow shows intent even while the responder is waiting.
4. The simulation counts the wait until the responder departs the stop line. Afterward, officer settings remain in force or AI timing gives extra priority to delayed queues. The fixed comparison uses its original rotation and queue order.

The example in **Run demo** measures an ambulance wait of **5 seconds under AI timing** and **38 seconds under fixed timing**. These figures depend on synthetic arrivals, the simulated yielding space and the event schedule.

![Emergency route](emergency.png)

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

## Two connected junctions

Choose **Two junctions** at the top, or **⋯ → Two connected junctions** on smaller screens. AI timing is above and fixed timing below, with the same vehicles. **Send an ambulance from A to B** tests priority at both junctions. **Block the road into B** fills the connecting road, so you can watch junction A hold traffic for B and serve other lanes. The layout is a simple diagram, not a real place.
