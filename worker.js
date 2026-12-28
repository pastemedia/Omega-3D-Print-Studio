import { swaps } from "./process.mjs";
import { prepare, layer, gcode } from "./slice.mjs";
import { zipSync, strToU8 } from "fflate";
import { pillars, supportLayer, exposure, header, footer } from "./process.mjs";
let job, printer, cachedPosts;
onmessage = async ({
  data: { project, step, index, infill, settings, exportAll },
}) => {
  try {
    if (project) {
      job = prepare(project, step);
      printer = project.bed;
      cachedPosts = null;
    }
    const changes = swaps(printer, settings.swaps, job.count);
    const posts = settings.supports ? (cachedPosts ??= pillars(job)) : [];
    const timing = job.resin ? exposure(settings, job.count) : null;
    if (!exportAll) {
      const i = Math.min(index, job.count - 1);
      postMessage({
        paths: layer(job, i, infill),
        filament: changes.filter((n) => n <= i + 1).length,
        swaps: changes.length,
        supports: supportLayer(job, i, posts),
        posts: posts.length,
        timing,
        index: i,
        count: job.count,
      });
      return;
    }
    const { resin, count, bed } = job;
    const files = {},
      chunks = job.resin ? [] : [header(printer)];
    const canvas = resin ? new OffscreenCanvas(bed[0] * 10, bed[1] * 10) : null;
    const ctx = canvas?.getContext("2d");
    let bytes = 0;
    for (let i = 0; i < count; i++) {
      const paths = layer(job, i, infill),
        supports = supportLayer(job, i, posts);
      if (resin) {
        ctx.fillStyle = "black";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.beginPath();
        for (const path of paths) {
          path.forEach(([x, y], j) =>
            ctx[j ? "lineTo" : "moveTo"](
              canvas.width / 2 + x * 10,
              canvas.height / 2 - y * 10,
            ),
          );
          ctx.closePath();
        }
        ctx.fillStyle = "white";
        ctx.fill("evenodd");
        ctx.beginPath();
        for (const path of supports)
          path.forEach(([x, y], j) =>
            ctx[j ? "lineTo" : "moveTo"](
              canvas.width / 2 + x * 10,
              canvas.height / 2 - y * 10,
            ),
          );
        ctx.fill();
        const png = new Uint8Array(
          await (await canvas.convertToBlob()).arrayBuffer(),
        );
        files[String(i + 1).padStart(5, "0") + ".png"] = png;
        bytes += png.length;
      } else {
        if (changes.includes(i + 1))
          chunks.push(
            "; Manual colour change before layer " +
              (i + 1) +
              "\nM600\nG90\nM83\n",
          );
        const code = gcode(job, i, paths.concat(supports));
        chunks.push(code);
        bytes += code.length;
      }
      if (bytes > 128e6)
        throw Error(
          "Output exceeds preview memory limit. Reduce the job size.",
        );
      if (i % 10 === 0) postMessage({ progress: i + 1 });
    }
    if (resin)
      files["exposure.csv"] = strToU8(
        "layer,exposure_seconds\n" +
          Array.from(
            { length: count },
            (_, i) =>
              i + 1 + "," + (i < timing.base ? timing.bottom : timing.normal),
          ).join("\n") +
          "\n",
      );
    if (resin)
      files["manifest.json"] = strToU8(
        JSON.stringify({
          layers: count,
          printer,
          exposureSeconds: timing,
          supportPosts: posts.length,
          layerHeightMm: job.step,
          pixelMm: 0.1,
          bed,
          orientation: "top view, Y up",
          purpose: "inspection only",
        }),
      );
    postMessage({
      result: resin
        ? zipSync(files, { level: 0 })
        : chunks.join("") + footer(job),
    });
  } catch (e) {
    postMessage({ error: e.message });
  }
};
