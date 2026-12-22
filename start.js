"use strict";
// Opening the site root shows the video analysis. The simulator stays at index.html.
if (location.pathname.endsWith("/") && !location.hash) location.replace("camera.html");
