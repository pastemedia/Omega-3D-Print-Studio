import init from "replicad-opencascadejs";
import wasmBinary from "replicad-opencascadejs/wasm";
import { setOC } from "replicad";
import { edgeSession, buildShape, tessellate } from "./cad.mjs";
const ready = init({
  instantiateWasm(imports, done) {
    WebAssembly.instantiate(wasmBinary, imports)
      .then(({ instance }) => done(instance))
      .catch((e) => postMessage({ error: e.message }));
  },
}).then(setOC);
let session;
onmessage = async ({ data }) => {
  try {
    await ready;
    if (data.edgeJob) {
      session ??= edgeSession(data.edgeJob);
      postMessage(session.run(data.edgeJob));
      return;
    }
    if (data.step) {
      const body = buildShape(data.feature);
      try {
        postMessage({ step: body.blobSTEP() });
      } finally {
        body.delete();
      }
      return;
    }
    const points = tessellate(data);
    postMessage({ points }, [points.buffer]);
  } catch (e) {
    postMessage({
      error:
        e.message ||
        "Open Cascade could not build this solid. Reduce the radius or curvature.",
    });
  }
};
