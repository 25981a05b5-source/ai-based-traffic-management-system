# Host the project on Railway

The [Dockerfile](../Dockerfile) runs the full project: simulator, video analysis, live mode and the SQLite database. Railway may charge for usage, so check your plan and set a usage limit.

1. In Railway, choose **New Project → Deploy from GitHub repo** and select this repository.
2. In the service, open **Variables** and add `LIVE_PASSWORD` with at least 8 characters. Live mode stays off without it.
3. Right-click the service, choose **Attach volume** and use the mount path `/data`. Without a volume, the database is lost at each deployment.
4. Under **Settings → Networking**, choose **Generate Domain**.

Open the address to reach the video analysis page. For `/live.html`, the browser asks for a user name and password: the name can be anything.

## What is different from the local app

- The server analyses the pictures, so visitors do not download the AI models.
- The server has no webcam and no video files. Choose **This device's camera**, **Video from this device**, an IP camera the internet can reach, or a sensor.
- Pictures travel to the server for analysis. They are not saved. Only people with the password can see the live pictures and the database.
- One live session is shared by everyone who has the password.
- Keep one replica. The live state is held in memory.
- If Railway is connected to your GitHub account, pushing to `main` deploys again. If you only pasted the public repository link, deploy again yourself in Railway. Each deployment ends a running live session.
