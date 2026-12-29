import {
  prepare,
  layerDetail,
  layerContours,
  gcode,
  estimateFdm,
} from "./slice.mjs";
import { zipSync, strToU8 } from "fflate";
import {
  materials,
  pillars,
  supportLayer,
  detectSuctionCups,
  exposure,
  resinEstimate,
  header,
  footer,
} from "./process.mjs";
let job,
  posts = null,
  bedName = null,
  cachedSuction = null,
  cachedFdmKey = "",
  cachedFdmEst = null;
onmessage = async ({
  data: { reqId, project, step, index, infill, settings, exportAll },
}) => {
  try {
    if (project || !job || job.step !== step) {
      job = prepare(project, step);
      posts = null;
      cachedSuction = null;
      cachedFdmKey = "";
      cachedFdmEst = null;
      bedName = project.bed;
    }
    if (settings.supports && posts === null) posts = pillars(job);
    const activePosts = settings.supports ? posts : [];
    const islands = activePosts.filter((p) => p.island).length;
    const supportStyle = settings.supportStyle || "columns";
    const mat = materials[settings.material] || materials.PLA;
    const adhesion =
      settings.adhesion ||
      (settings.brim > 0 ? "brim" : "none");
    const brimMm = adhesion === "brim" ? settings.brim ?? 4 : 0;
    const fdmOpts = {
      walls: settings.walls ?? 2,
      pattern: settings.pattern || "rectilinear",
      seam: settings.seam || "aligned",
      adhesion,
      brim: brimMm,
      bridges: settings.bridges !== false,
      retract: settings.retract ?? mat.retract,
      cooling: settings.cooling !== false,
      fanMax: mat.fan,
      speedMmS: mat.speedMmS,
      zhop: settings.zhop ?? 0,
    };
    const timing = job.resin ? exposure(settings, job.count) : null;
    const resinEst = job.resin ? resinEstimate(settings, job.count) : null;
    if (job.resin && cachedSuction === null) {
      cachedSuction = detectSuctionCups(job, layerContours);
    }
    if (!exportAll) {
      const i = Math.min(index, job.count - 1);
      const det = layerDetail(job, i, infill, fdmOpts);
      const sups = supportLayer(job, i, activePosts, supportStyle);
      let fdmEst = null;
      let gcodePreview = "";
      if (!job.resin) {
        const key = [
          mat.name,
          infill,
          fdmOpts.walls,
          fdmOpts.pattern,
          adhesion,
          brimMm,
          settings.supports ? 1 : 0,
          supportStyle,
        ].join("|");
        if (key !== cachedFdmKey) {
          const stride = Math.max(1, Math.ceil(job.count / 45));
          const samples = [];
          for (let s = 0; s < job.count; s += stride) {
            samples.push(
              layerDetail(job, s, infill, fdmOpts).paths.concat(
                supportLayer(job, s, activePosts, supportStyle),
              ),
            );
          }
          cachedFdmEst = estimateFdm(
            job,
            samples,
            job.count / samples.length,
            mat,
          );
          cachedFdmKey = key;
        }
        fdmEst = cachedFdmEst;
        if (settings.includeGcode) {
          const code = gcode(job, i, det.paths.concat(sups), {
            retract: fdmOpts.retract,
            cooling: fdmOpts.cooling,
            fanMax: fdmOpts.fanMax,
            speedMmS: fdmOpts.speedMmS,
            zhop: fdmOpts.zhop,
            bridgePaths: det.bridges,
          });
          const lines = code.split("\n");
          gcodePreview =
            lines.slice(0, 60).join("\n") +
            (lines.length > 60
              ? `\n; ... (${lines.length - 60} more lines in this layer)`
              : "");
        }
      }
      postMessage({
        reqId,
        brim: det.brim,
        walls: det.walls,
        bridges: det.bridges,
        infillPaths: det.infill,
        paths: det.paths,
        supports: sups,
        posts: activePosts.length,
        islands,
        suctionCups: cachedSuction || { count: 0, layers: [] },
        timing,
        resinEst,
        fdmEst,
        gcodePreview,
        index: i,
        count: job.count,
        bounds: job.bounds,
      });
      return;
    }
    const { resin, count, bed } = job;
    const files = {},
      chunks = job.resin ? [] : [header(project?.bed || bedName, mat)];
    const canvas = resin ? new OffscreenCanvas(bed[0] * 10, bed[1] * 10) : null;
    const ctx = canvas?.getContext("2d");
    const aa = Boolean(settings.aa);
    let bytes = 0;
    for (let i = 0; i < count; i++) {
      const det = layerDetail(job, i, infill, fdmOpts),
        supports = supportLayer(job, i, activePosts, supportStyle);
      if (resin) {
        ctx.fillStyle = "black";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.filter = aa ? "blur(0.6px)" : "none";
        ctx.beginPath();
        for (const path of det.paths) {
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
        ctx.filter = "none";
        const png = new Uint8Array(
          await (await canvas.convertToBlob()).arrayBuffer(),
        );
        files[String(i + 1).padStart(5, "0") + ".png"] = png;
        bytes += png.length;
      } else {
        const code = gcode(job, i, det.paths.concat(supports), {
          retract: fdmOpts.retract,
          cooling: fdmOpts.cooling,
          fanMax: fdmOpts.fanMax,
          speedMmS: fdmOpts.speedMmS,
          zhop: fdmOpts.zhop,
          bridgePaths: det.bridges,
        });
        chunks.push(code);
        bytes += code.length;
      }
      if (bytes > 128e6)
        throw Error(
          "Output exceeds preview memory limit. Reduce the job size.",
        );
      if (i % 10 === 0) postMessage({ reqId, progress: i + 1 });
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
          printer: project?.bed || bedName,
          exposureSeconds: timing,
          supportPosts: activePosts.length,
          supportStyle,
          islands,
          suctionCups: cachedSuction || { count: 0, layers: [] },
          liftMm: Number.isFinite(settings.liftMm) ? settings.liftMm : 5,
          liftSpeedMmMin: Number.isFinite(settings.liftSpeed)
            ? settings.liftSpeed
            : 60,
          restSeconds: Number.isFinite(settings.restSec) ? settings.restSec : 1,
          antiAliasing: aa,
          estimatedPrintMinutes: Number(resinEst.totalMinutes.toFixed(1)),
          layerHeightMm: job.step,
          pixelMm: 0.1,
          bed,
          orientation: "top view, Y up",
          purpose: "inspection only",
        }),
      );
    postMessage({
      reqId,
      result: resin
        ? zipSync(files, { level: 0 })
        : chunks.join("") + footer(job),
    });
  } catch (e) {
    postMessage({ reqId, error: e.message });
  }
};
