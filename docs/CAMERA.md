# Four-camera junction monitoring

## Present the dashboard

1. Double-click **Start Tracking Demo.cmd**. Leave the service window open. The launcher uses Python 3.10 and installs [dependencies](../requirements.txt) over the internet the first time. The recordings and models run locally after setup.
2. Open [the dashboard](http://127.0.0.1:5077/tracking.html) if it did not open automatically. The four views share a clock.
3. The first recording, **13 Mar 2024 · East approach**, starts at 00:08. Watch the **East** count and the blue vehicle box near 00:12. Around 00:15 the car enters the junction and several cameras can see it at once. Green boxes show vehicles in the junction, which are not added to the approach counts. Purple boxes mark detected people.
4. Choose **15 Mar 2024 · West approach**. Playback starts at 00:15. The car is visible on the west approach near 00:19. Pause or drag the timeline to inspect all four cameras. The circular arrow starts at 00:00. **Show approach** jumps close to the vehicle's arrival.
5. For an unobstructed look, switch off **Tracking boxes** and **Incoming lane areas**. The numbers continue to update. A silent backup screen recording is saved locally in the docs folder as **FlowPilot-CCTV-Demo.webm**.

## Recordings and timing

The [U.S. DOT Intersection Safety Challenge Stage 1B collection](https://data.transportation.gov/Roadways-and-Bridges/Intersection-Safety-Challenge-Stage-1B-Training-Da/vq7s-mv3v) includes synchronized visual cameras at the Turner-Fairbank Highway Research Center in McLean, Virginia. These are daylight trials from the [public sample](https://catalog.data.gov/dataset/intersection-safety-challenge-stage-1b-sample). Each trial has a single test car and pedestrians. They show light traffic at a controlled facility. They do not establish performance on crowded roads, Indian traffic or active emergencies.

| Recording | Capture time as supplied | Duration | Maximum spread across four source timestamps |
| --- | --- | --- | --- |
| [254](../assets/cctv/isc-254.json) | 13 March 2024, 11:03:40 | 23 s | 62.11 ms |
| [942](../assets/cctv/isc-942.json) | 15 March 2024, 09:41:17 | 34 s | 70.67 ms |

We assigned cameras **8, 5, 6, 7** to the **north, east, south and west** approach regions using the FHWA site diagram and viewing directions in the U.S. DOT ISC Stage 1B ITS DataHub Metadata, figures 2, 17 and 18. The cameras are offset. Only a small part of the north approach near the crossing appears at the left edge of camera 8. Counts can only cover the highlighted areas. The two runs exercise east and west arrivals.

The local **docs/Original-CCTV.zip** archive contains the eight source MP4s, their eight timing files, a source note and the FHWA metadata PDF. The archive and backup screen recording stay outside Git.

The [alignment script](../vision/sync_cctv.py) pairs each original `VisualCamera{camera}_Run_{run}.mp4` with its corresponding `_frame-timing.csv`. For each point on a shared 15 frames per second timeline, it selects the nearest timestamp for each camera. The clips in [assets/cctv](../assets/cctv) are silent 640 × 360 WebM copies of those aligned intervals. Frame counts and indices appear in each manifest. The table reports the original capture times, excluding any browser playback jitter.

To regenerate the files from extracted source pairs in a common folder, run the following commands from the project root with the project dependencies installed.

```powershell
python vision/sync_cctv.py C:\path\to\source 254 --start 2024-03-13T11:03:40 --seconds 23
python vision/sync_cctv.py C:\path\to\source 942 --start 2024-03-15T09:41:17 --seconds 34
```

## How to read the estimates

- [The service](../vision/junction.py) uses OpenCV to decode four aligned frames twice per second. A single YOLOv8n pass on a four-view image detects vehicles and people. Detection results are cached in memory. Playback can pause for analysis on slower machines. No signal commands or simulator events come from this screen.
- [The dashboard](../tracking.js) matches nearby detections within each view and interpolates boxes between samples. **On approach** counts vehicles inside the marked incoming polygons. **Waiting** counts those that stay near a fixed point there for two seconds or longer. **Moving** covers the remaining approach detections, including stops too short to classify. **Longest wait** refers to the longest current observed stop on approach.
- Only the designated approach region of each camera contributes to queues. Detections inside the junction appear separately. The tracker does not identify a vehicle across cameras. Small or obscured objects may be missed, detections can flicker and a changed track can reset a wait. Seeking starts a fresh tracking history.
- These examples may show no waiting vehicles at all, even when a car stops beyond the approach. Use **Simulator** for a heavy-traffic or emergency exercise. These recordings cannot respond to the simulated light.

## Analyse your own traffic clips

Choose **Custom clips** to open the separate [Camera lab](http://127.0.0.1:5077/camera.html). Use **View in simulator** after pausing or completing a run to compare the two strategies.

- Use **Add video** for one to four local, browser-compatible clips, such as H.264 MP4 or WebM. Start the clips at a common time. Keep the camera stationary, looking at one approaching queue. Avoid dashcams, panning, parking areas and departing traffic.
- Drag a rectangle over the queue before analysis. Double-click to restore the full view. Pause and reset before changing the area. Use **Change** or **Remove** to start over with another clip.
- Select **Analyse**. One JPEG per second of footage per lane is processed on the loopback interface. Playback may run slower than real time. Blue boxes indicate tracked vehicles, green indicates estimated waiting, amber indicates an unconfirmed service and red indicates a confirmed model match. Percentages are classifier scores, not calibrated probabilities of an emergency.
- The **waiting** count comes from nearly stationary tracks visible in the selected camera area. The **average wait** is calculated by the simulated signal controller after these tracks generate events. A recording cannot change in response to a simulated signal.
- Analysis pauses if a frame cannot be processed. Reset the run or choose **Simulator**. The separate [offline simulator](../index.html) works without Python. A run ends when all clips finish or at 24 hours.

## From pixels to an event

1. [OpenCV and YOLOv8n](../vision/model.py) localize cars, motorcycles, bicycles, buses and trucks. The pretrained detector has no separate auto-rickshaw class. An auto may be grouped with a car or missed.
2. A [two-pass tracker](../vision/tracker.py) matches boxes using predicted motion and overlap. It associates high-confidence detections first and then tries weaker detections for established tracks. This is a small custom implementation inspired by ByteTrack. It has no re-identification network.
3. The trained model evaluates eligible vehicle crops of at least 36 pixels in both dimensions. It scores the whole vehicle together with its roof strip. A second roof-only check cancels the alert if the roof does not look like a responder's, which helps reject vehicles that only share the paint colours. It does not detect flashing or sound. Two consecutive one-second samples of the same track must agree on the service above its threshold. The simulator gives that track priority even if moving. Markings alone do not establish an active emergency. Small, unmarked or fast vehicles may be missed.
4. A regular track generates one arrival after two seconds near its starting position. Movement beyond the larger of three pixels and 9% of the shorter side restarts the timer. A later emergency match upgrades a queued arrival in place. A departed simulated vehicle cannot be recalled. IDs can change after occlusion or when the camera moves.
5. [The simulation](../engine.js) runs with synthetic arrivals disabled. Both controllers receive the same inputs. Ordinary turn choices use the simulator's seeded routing rules. Emergency vehicles default to straight. The adaptive controller uses its existing synthetic time profile and updates forecasts with the new arrival events. It gives more weight to long waits during the 35-second recovery period. A 90-second average is a target and can be exceeded.

## Local storage and testing

The [Flask application](../server.py) listens on 127.0.0.1 port 5077. Only selected application files and the eight CCTV videos are served. The CCTV monitor uses an in-memory cache. The following storage details apply to custom clips. The browser sends sampled JPEGs to the same origin. Uploaded clips, filenames, number plates and extracted images are not written to the database. Run ID, time, approach, observed waiting count, alert total and demo flag are stored per sample in `%LOCALAPPDATA%\FlowPilotLab\history.sqlite3`. At startup the service removes entries over 30 days old. Recent analyses shows the last five runs. Saved totals are for review. The vision weights do not update automatically from user footage.

From the project folder in PowerShell, after the launcher has installed the dependencies, run the checks below.

```powershell
$python = "$env:LOCALAPPDATA\FlowPilotLab\runtime\Scripts\python.exe"
& $python -m unittest discover -s tests -p "test_*.py"
node --test tests/engine.test.js tests/tracking.test.js
```

See the [model evaluation and training instructions](../models/README.md) for the test results and limitations.

