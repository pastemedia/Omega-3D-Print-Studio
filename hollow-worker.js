import init from "manifold-3d";
import wasmBinary from "manifold-3d/manifold.wasm";
import { changeShape } from "./tools.mjs";
onmessage = async ({ data: { o, options } }) => {
  try {
    const k = await init({ wasmBinary });
    k.setup();
    postMessage({ solid: changeShape(k, o, "hollow", options) });
  } catch (e) {
    postMessage({ error: e.message || "Unable to hollow this mesh." });
  }
};
