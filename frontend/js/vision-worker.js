"use strict";
// Runs the vision models off the main thread for the public site.
importScripts("../assets/ort/ort.wasm.min.js", "vision-core.js");
const { Detector, Tracker, readHead, exposePool, POOL } = Vision;
let detector,
  run,
  trackers = [];

async function download(files) {
  const sizes = files.map(() => [0, 0]);
  return Promise.all(
    files.map(async ([url, size], i) => {
      const response = await fetch(url);
      if (!response.ok) throw Error("Cannot download " + url);
      const reader = response.body.getReader(),
        parts = [];
      sizes[i] = [0, size];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        sizes[i][0] += value.length;
        const sum = (k) => sizes.reduce((a, s) => a + s[k], 0);
        postMessage({ progress: Math.min(99, Math.round((100 * sum(0)) / files.reduce((a, f) => a + f[1], 0))) });
      }
      return new Uint8Array(await new Blob(parts).arrayBuffer());
    }),
  );
}
async function load() {
  ort.env.wasm.wasmPaths = new URL("../assets/ort/", location.href).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const [yoloFile, mobileFile] = await download([
    ["../../models/yolov8n.onnx", 12851087],
    ["../../models/mobilenetv2-7.onnx", 14246826],
  ]);
  const head = readHead(await (await fetch("../../models/responders.json")).json());
  const yolo = await ort.InferenceSession.create(yoloFile);
  const mobile = await ort.InferenceSession.create(exposePool(mobileFile));
  const call = (session, size, output) => async (data) => {
    const tensor = new ort.Tensor("float32", data, [1, 3, size, size]);
    const result = await session.run({ [session.inputNames[0]]: tensor }, [output]);
    return result[output].data;
  };
  detector = new Detector(call(yolo, 640, yolo.outputNames[0]), call(mobile, 224, POOL), head);
}
let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.type === "load") await load();
      else if (data.run !== run) {
        run = data.run;
        trackers = [];
      }
      const result =
        data.type === "load"
          ? {}
          : await (trackers[data.lane] ??= new Tracker()).process(data.image, detector, data.t);
      postMessage({ id: data.id, result });
    } catch (error) {
      postMessage({ id: data.id, error: error.message });
    }
  });
};
