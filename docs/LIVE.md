# Live cameras and database

Live mode reads up to four roads at the same time, decides which road should get green, and saves every reading and signal command in an SQLite database. It runs on your own computer, not on GitHub Pages. It can also be [hosted on Railway](RAILWAY.md).

**It recommends a signal. It does not control a physical traffic light.** Real use needs an approved signal controller with its own safety hardware, tested cameras and permission from the traffic authority.

## Start it

1. Double-click **Start Live.cmd** and keep its window open.
2. Choose a source for each road. One road is enough.
3. Click **Start live**. Click **Stop** when you finish.

## Give it data

| Source | What to do |
| --- | --- |
| Phone or laptop camera | Choose **This device's camera** and allow it. The page must stay open. |
| Video from this device | Choose **Video from this device** and pick the file. The page must stay open. |
| Webcam | Choose **Webcam**. Aim it at one incoming road and keep it still. |
| IP or CCTV camera | Choose **IP camera address** and enter its `rtsp://` or `http://` address. The camera's manual or app shows it. |
| Phone | Use an IP camera app that gives an address, then enter it as above. |
| Recorded video | Put it in the `videos` folder and reload the page, or choose **Video file path**. It plays at normal speed and repeats. |
| Sensor or other software | Choose **Sensor or other software**, then send counts as shown below. |

Each camera should be fixed and show one incoming road. Vehicles on other roads in the picture are counted too. A camera address is kept in memory only. The database stores its host name without the user name, password or path.

To send counts from another program on the same computer:

```powershell
$headers = @{ Origin = "http://127.0.0.1:5077"; "X-FlowPilot" = "1" }
$body = @{ road = "West"; vehicles = 7; waiting = 5; emergency = $null } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:5077/api/live/reading -Headers $headers -Body $body -ContentType "application/json"
```

`road` is North, East, South or West. `waiting` is required. `emergency` can be `Ambulance`, `Fire engine` or `Police`. Send a reading at least every five seconds.

## How it chooses

1. A road with a detected ambulance, fire engine or police vehicle goes next. The request is remembered for 30 seconds if the vehicle is briefly hidden.
2. Otherwise a road that has waited 60 seconds goes next.
3. Otherwise the longest queue goes next. Every 10 seconds of waiting counts like one more vehicle.

Green lasts about 2 seconds per waiting vehicle, from 8 to 45 seconds. An emergency on another road can end it after 5. Every change has 3 seconds of amber and 2 seconds of all red. An emergency green can last up to 90 seconds. A road with no picture or data for 6 seconds still gets regular turns.

These rules use the queues measured now. They are simpler than the simulator's controller, which also forecasts demand and handles pedestrians, buses and officers. The simulator's benchmark results do not apply to live mode.

## The database

The file is `%LOCALAPPDATA%\FlowPilotLab\history.sqlite3`. Open it with a tool such as DB Browser for SQLite, or download the tables as CSV from the page. Readings and signals older than 30 days are deleted when the app starts. Pictures and video are never saved.

| Table | One row for | Columns |
| --- | --- | --- |
| `live_sessions` | Each run | id, started, ended, sources |
| `live_readings` | Each analysed picture or sensor reading | session, time, road, vehicles, waiting, longest_wait, emergency, types |
| `live_signals` | Each signal command | session, time, command, reason, north, east, south, west |

For example, the busiest road in each hour:

```sql
SELECT substr(time, 1, 13) AS hour, road, ROUND(AVG(waiting), 1) AS average_waiting
FROM live_readings GROUP BY hour, road ORDER BY hour, average_waiting DESC;
```

## Read the signal from other software

`GET http://127.0.0.1:5077/api/live` returns the current light for each road, the reason, and the latest counts. `/api/live/signals` and `/api/live/readings` return recent rows, with an optional `limit` up to 500. The service accepts connections from this computer only.

## Limits

- Analysis takes longer with more cameras. With three videos on the development laptop, each road was updated about every two to three seconds.
- An emergency needs three matching pictures in a row, so a fast vehicle can pass before it is confirmed.
- Counts are estimates. Autos can be labelled as cars, buses or trucks.
- Recorded traffic cannot react to the signal.
