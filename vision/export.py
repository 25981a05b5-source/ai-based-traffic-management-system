"""Write the trained heads as JSON for the browser version. Run after training."""
import base64
import json

import numpy as np

from vision.model import MODELS


def export():
    with np.load(MODELS/"responders.npz", allow_pickle=False) as head:
        out = {name: base64.b64encode(head[name].astype("<f4").tobytes()).decode()
               if head[name].size > 4 else head[name].astype(float).tolist() for name in head.files}
    (MODELS/"responders.json").write_bytes((json.dumps(out)+"\n").encode())


if __name__ == "__main__":
    export()
