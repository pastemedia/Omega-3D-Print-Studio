import occt from "occt-import-js";
import wasmBinary from "occt-import-js/dist/occt-import-js.wasm";
onmessage = async ({ data }) => {
  try {
    const engine = await occt({ wasmBinary });
    const model = engine.ReadStepFile(new Uint8Array(data), {
      linearUnit: "millimeter",
      linearDeflectionType: "absolute_value",
      linearDeflection: 0.08,
      angularDeflection: 0.35,
    });
    if (!model.success || !model.meshes?.length)
      throw Error("Could not tessellate this STEP.");
    let total = 0;
    const parts = model.meshes.map((m) => {
      const v = m.attributes.position.array,
        ids = m.index.array;
      total += ids.length;
      if (total > 300000) throw Error("STEP exceeds 100,000 triangles.");
      const points = new Float32Array(ids.length * 3);
      ids.forEach((id, j) => {
        for (let k = 0; k < 3; k++) points[j * 3 + k] = v[id * 3 + k];
      });
      const color = m.color
        ? "#" +
          m.color
            .map((x) =>
              Math.round(x * 255)
                .toString(16)
                .padStart(2, "0"),
            )
            .join("")
        : null;
      return { points, color };
    });
    postMessage({ parts });
  } catch (e) {
    postMessage({ error: e.message || "STEP conversion failed." });
  }
};
