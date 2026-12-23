# Road camera and Camera lab

## Present the road camera

1. Double-click **Start Tracking Demo.cmd**. Leave the service window open. The launcher uses Python 3.10 and installs [dependencies](../backend/requirements.txt) over the internet the first time. The video and models run locally after setup.
2. Open [Road camera](http://127.0.0.1:5077/tracking.html) if it did not open automatically. The first run analyses about ten seconds of video before playing. It then repeats without a new analysis.
3. Blue boxes mark moving vehicles. Amber boxes mark vehicles that have stayed near the same spot for at least two seconds.
4. Switch off **Tracking boxes** and **Lane areas** for a clear view. The numbers continue to update.

## Set up a road video

The repository does not include a video. Our reference clip is a 10-second iStock preview (866517852) of a busy Indian road. It is watermarked and not licensed for redistribution, so it stays on the local computer.

1. Save an H.264 MP4 from a fixed camera as `backend/cctv/reference.mp4`. Git ignores MP4 files.
2. Edit [reference.json](../backend/cctv/reference.json). Set the title, place, source, width and height. `road` outlines the area to count. Each entry in `dividers` is a line between two lanes, listed from top to bottom and ordered from left to right. All points are pixels in the original picture.
3. Reload the page. It reports a problem if the picture size does not match the setup.

## How to read the estimates

- [The service](../backend/vision/road.py) runs YOLOv8n on two frames per second and keeps vehicles whose ground contact is inside the road outline. Results are cached in memory.
- [The page](../frontend/js/tracking.js) matches nearby detections between samples and moves the boxes smoothly between them. Seeking does not change the counts.
- Lane numbers are estimates from hand-drawn lines. Vehicles often straddle lanes. Autos have no class of their own and may appear as cars, buses or trucks. Small or hidden vehicles may be missed.
- We have not measured the counts against hand-labelled footage. This page does not look for emergency vehicles. Use **Custom clips** for that.
- The recording cannot respond to the simulated signal, and no signal commands or simulator events come from this page.

## Analyse your own traffic clips

Choose **Custom clips** to open the separate [Camera lab](http://127.0.0.1:5077/camera.html). Use **View in simulator** after pausing or completing a run to compare the two strategies.

- Use **Add video** for one to four local, browser-compatible clips, such as H.264 MP4 or WebM. Start the clips at a common time. Keep the camera stationary, looking at one approaching queue. Avoid dashcams, panning, parking areas and departing traffic.
- Drag a rectangle over the queue before analysis. Double-click to restore the full view. Pause and reset before changing the area. Use **Change** or **Remove** to start over with another clip.
- Select **Analyse**. One JPEG per second of footage per lane is processed on the loopback interface. Playback may run slower than real time. Blue boxes indicate tracked vehicles, green indicates estimated waiting, amber indicates an unconfirmed service and red indicates a confirmed model match. Percentages are classifier scores, not calibrated probabilities of an emergency.
- The **waiting** count comes from nearly stationary tracks visible in the selected camera area. The **average wait** is calculated by the simulated signal controller after these tracks generate events. A recording cannot change in response to a simulated signal.
- Analysis pauses if a frame cannot be processed. Reset the run or choose **Simulator**. The separate [offline simulator](../frontend/index.html) works without Python. A run ends when all clips finish or at 24 hours.

## From pixels to an event

1. [OpenCV and YOLOv8n](../backend/vision/model.py) localize cars, motorcycles, bicycles, buses and trucks. The pretrained detector has no separate auto-rickshaw class. An auto may be grouped with a car or missed.
2. A [two-pass tracker](../backend/vision/tracker.py) matches boxes using predicted motion and overlap. It associates high-confidence detections first and then tries weaker detections for established tracks. This is a small custom implementation inspired by ByteTrack. It has no re-identification network.
3. The trained model evaluates eligible vehicle crops of at least 36 pixels in both dimensions. It scores the whole vehicle together with its roof strip. A second roof-only check cancels the alert if the roof does not look like a responder's, which helps reject vehicles that only share the paint colours. Lit red or amber siren lights on the roof skip that check and let a less certain match count. It does not detect flashing or sound. Three consecutive one-second samples of the same track must agree on the service above its threshold. Until a match is confirmed, the page shows the ordinary vehicle name. The simulator gives that track priority even if moving. Markings alone do not establish an active emergency. Small, unmarked or fast vehicles may be missed.
4. A regular track generates one arrival after two seconds near its starting position. Movement beyond the larger of three pixels and 9% of the shorter side restarts the timer. A later emergency match upgrades a queued arrival in place. A departed simulated vehicle cannot be recalled. IDs can change after occlusion or when the camera moves.
5. [The simulation](../frontend/js/engine.js) runs with synthetic arrivals disabled. Both controllers receive the same inputs. Ordinary turn choices use the simulator's seeded routing rules. Emergency vehicles default to straight. The adaptive controller uses its existing synthetic time profile and updates forecasts with the new arrival events. It gives more weight to long waits during the 35-second recovery period. A 90-second average is a target and can be exceeded.

## Browser version

The [live demo](https://25981a05b5-source.github.io/ai-based-traffic-management-system/) has no server. A [worker](../frontend/js/vision-worker.js) runs the same two ONNX models with ONNX Runtime Web, and [vision-core.js](../frontend/js/vision-core.js) repeats the Python detection and tracking steps. Videos stay in the browser. Run history and the Road camera page need the local server, so they are hidden there.

On 138 test photos it gave the same verdict as the Python version on 137. It wrongly reported police on one ordinary truck. Waiting counts and events matched on two test clips. It is slower than the local server. A [service worker](../frontend/sw.js) lets it use several CPU cores.

## Local storage and testing

The [Flask application](../backend/server.py) listens on 127.0.0.1 port 5077. Only selected application files and the road video are served. The road camera uses an in-memory cache. The following storage details apply to custom clips. The browser sends sampled JPEGs to the same origin. Uploaded clips, filenames, number plates and extracted images are not written to the database. Run ID, time, approach, observed waiting count, alert total and demo flag are stored per sample in `%LOCALAPPDATA%\FlowPilotLab\history.sqlite3`. At startup the service removes entries over 30 days old. Recent analyses shows the last five runs. Saved totals are for review. The vision weights do not update automatically from user footage.

From the project folder in PowerShell, after the launcher has installed the dependencies, run the checks below.

```powershell
$python = "$env:LOCALAPPDATA\FlowPilotLab\runtime\Scripts\python.exe"
& $python -m unittest discover -s tests -p "test_*.py"
node --test tests/engine.test.js tests/tracking.test.js
```

See the [model evaluation and training instructions](../models/README.md) for the test results and limitations.

