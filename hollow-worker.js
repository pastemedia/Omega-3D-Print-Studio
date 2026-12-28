import init from "manifold-3d";
import wasmBinary from "manifold-3d/manifold.wasm";
import { changeShape } from "./tools.mjs";
const ready = init({ wasmBinary }).then((k) => {
  k.setup();
  return k;
});
let source;
onmessage = async ({ data: { o, action = "hollow", options } }) => {
  try {
    if (o) source = o;
    postMessage({ solid: changeShape(await ready, source, action, options) });
  } catch (e) {
    postMessage({ error: e.message || "Mesh operation failed." });
  }
};
