"""Public server entry point, used by the Dockerfile. Local use stays in server.py."""
import os
from pathlib import Path

import cv2

from .server import create_app

# Containers report every CPU of the host machine, which would start far too many threads.
cv2.setNumThreads(int(os.environ.get("CV_THREADS", "2")))
domain = os.environ.get("RAILWAY_PUBLIC_DOMAIN")
app = create_app(
    Path(os.environ.get("RAILWAY_VOLUME_MOUNT_PATH", "/data")),
    hosted=dict(hosts=[h for h in (domain, ".up.railway.app", "healthcheck.railway.app") if h],
                password=os.environ.get("LIVE_PASSWORD")),
)
