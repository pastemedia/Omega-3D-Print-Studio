import { guardOverlaps } from "./overlap-guard.mjs";
import { compareFits } from "./fit-check.mjs";
import { inspectBody } from "./preflight.mjs";
import { study } from "./motion.mjs";
import { meshRoundSession } from "./mesh-round.mjs";
let round;
import init from "manifold-3d";
import wasmBinary from "manifold-3d/manifold.wasm";
import { changeShape } from "./tools.mjs";
const ready = init({ wasmBinary }).then((k) => {
  k.setup();
  return k;
});
let source;
onmessage = async ({
  data: {
    guard,
    fit,
    inspection,
    motion,
    edgeJob,
    o,
    action = "hollow",
    options,
  },
}) => {
  try {
    if (guard) {
      postMessage({
        blocked: guardOverlaps(await ready, guard.before, guard.after),
      });
      return;
    }
    if (fit) {
      postMessage({ rows: compareFits(await ready, fit) });
      return;
    }
    if (inspection) {
      const report = inspectBody(await ready, inspection);
      postMessage({ report }, [
        report.positions.buffer,
        report.thickness.buffer,
        report.areas.buffer,
        report.slope.buffer,
      ]);
      return;
    }
    if (motion) {
      const result = study(
        await ready,
        motion.project,
        motion.options,
        (done, total) => postMessage({ done, total }),
      );
      postMessage({ result });
      return;
    }
    if (edgeJob) {
      round ??= meshRoundSession(await ready, edgeJob.points);
      postMessage(round(edgeJob));
      return;
    }
    if (o) source = o;
    postMessage({ solid: changeShape(await ready, source, action, options) });
  } catch (e) {
    postMessage({ error: e.message || "Mesh operation failed." });
  }
};
