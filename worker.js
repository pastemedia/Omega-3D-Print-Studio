import {
  prepare,
  layerDetail,
  layerContours,
  computeAdaptiveLayers,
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
import { encodeGoo } from "./goo.mjs";

let job,
  posts = null,
  bedName = null,
  isCustomBed = false,
  cachedSuction = null,
  cachedAdaptive = null,
  cachedFdmKey = "",
  cachedFdmEst = null;

function mergeManualPosts(autoPosts, manualAdd, manualRemove) {
  let out = autoPosts.filter(
    (p) =>
      !(manualRemove || []).some(
        (r) => Math.hypot(r.X - p.X, r.Y - p.Y) < 2.5,
      ),
  );
  for (const a of manualAdd || []) {
    out.push({
      X: Math.round(a.X * 100) / 100,
      Y: Math.round(a.Y * 100) / 100,
      h: a.h ?? job.count * job.step,
      steep: true,
      manual: true,
    });
  }
  return out;
}

onmessage = async ({
  data: {
    reqId,
    project,
    step,
    index,
    infill,
    settings,
    exportAll,
    exportGoo,
    getToolpath3d,
  },
}) => {
  try {
    if (project || !job || job.step !== step) {
      job = prepare(project, step);
      posts = null;
      cachedSuction = null;
      cachedAdaptive = null;
      cachedFdmKey = "";
      cachedFdmEst = null;
      bedName = project.bed;
      isCustomBed = Boolean(project.customBed);
    }
    if (settings.supports && posts === null) posts = pillars(job);
    const basePosts = settings.supports ? posts : [];
    const activePosts = mergeManualPosts(
      basePosts,
      settings.manualAdd,
      settings.manualRemove,
    );
    const islands = activePosts.filter((p) => p.island).length;
    const supportStyle = settings.supportStyle || "columns";
    const mat = materials[settings.material] || materials.PLA;
    const adhesion =
      settings.adhesion || (settings.brim > 0 ? "brim" : "none");
    const brimMm = adhesion === "brim" ? settings.brim ?? 4 : 0;
    const useAdaptive = !job.resin && Boolean(settings.adaptiveLayers);
    if (useAdaptive && !cachedAdaptive) {
      cachedAdaptive = computeAdaptiveLayers(job, step);
    }
    const schedule = useAdaptive ? cachedAdaptive : null;
    const totalCount = schedule ? schedule.length : job.count;
    const fdmOpts = {
      walls: settings.walls ?? 2,
      pattern: settings.pattern || "rectilinear",
      seam: settings.seam || "aligned",
      adhesion,
      brim: brimMm,
      bridges: settings.bridges !== false,
      retract: settings.retract ?? mat.retract,
      cooling: settings.cooling !== false,
      combing: true,
      fanMax: mat.fan,
      speedMmS: mat.speedMmS,
      zhop: settings.zhop ?? 0,
      elephantFootMm: Number(settings.elephantFootMm) || 0,
      wipeMm: Number(settings.wipeMm) || 0,
      arcFitting: Boolean(settings.arcFitting),
      primeTower: Boolean(settings.primeTower),
      totalCount,
    };
    const fwOpts = {
      firmware: settings.firmware || "auto",
      pa: Number(settings.pa) || 0,
      accel: Number(settings.accel) || 0,
    };
    const swapList = Array.isArray(settings.colorSwaps)
      ? settings.colorSwaps
      : job.colorSwaps || [];
    const swapForLayer = (layerIdx, zTopMm, zPrevMm) => {
      if (!swapList.length) return null;
      const hit = swapList.find((s) => s.zMm > zPrevMm + 1e-4 && s.zMm <= zTopMm + 1e-4);
      if (!hit) return null;
      return { slot: hit.slot, mode: settings.swapMode || "m600" };
    };
    const distinctExt = new Set(job.triangles.map((t) => t.extruder || 1)).size;
    const toolChanges = (distinctExt > 1 ? distinctExt - 1 : 0) + swapList.length;
    const timing = job.resin ? exposure(settings, totalCount) : null;
    const resinEst = job.resin ? resinEstimate(settings, totalCount) : null;
    if (job.resin && cachedSuction === null) {
      cachedSuction = detectSuctionCups(job, layerContours);
    }

    if (getToolpath3d) {
      const stride = Math.max(1, Math.ceil(totalCount / 80));
      const layers3d = [];
      for (let i = 0; i < totalCount; i += stride) {
        const slab = schedule ? schedule[i] : null;
        const lOpts = slab
          ? { ...fdmOpts, zMid: slab.zMid, layerH: slab.h }
          : fdmOpts;
        const det = layerDetail(job, i, infill, lOpts);
        const av = supportStyle === "tree" ? layerContours(job, i) : null;
        const sups = supportLayer(job, i, activePosts, supportStyle, av);
        layers3d.push({
          index: i,
          z: slab ? slab.zTop : (i + 1) * job.step,
          brim: det.brim,
          walls: det.walls,
          bridges: det.bridges,
          infill: det.infill,
          supports: sups,
        });
      }
      postMessage({
        reqId,
        toolpath3d: layers3d,
        count: totalCount,
        bed: job.bed,
      });
      return;
    }

    if (!exportAll && !exportGoo) {
      const i = Math.min(index, totalCount - 1);
      const slab = schedule ? schedule[i] : null;
      const zTopMm = slab ? slab.zTop : (i + 1) * job.step;
      const zPrevMm = slab ? slab.zTop - slab.h : i * job.step;
      const lOpts = slab
        ? { ...fdmOpts, zMid: slab.zMid, layerH: slab.h }
        : fdmOpts;
      const det = layerDetail(job, i, infill, lOpts);
      const contoursMM = job.resin ? det.walls : layerContours(job, i);
      const sups = supportLayer(
        job,
        i,
        activePosts,
        supportStyle,
        supportStyle === "tree" ? contoursMM : null,
      );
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
          useAdaptive ? 1 : 0,
          activePosts.length,
          supportStyle,
          fdmOpts.elephantFootMm,
        ].join("|");
        if (key !== cachedFdmKey) {
          const stride = Math.max(1, Math.ceil(totalCount / 40));
          const samples = [];
          for (let s = 0; s < totalCount; s += stride) {
            const sl = schedule ? schedule[s] : null;
            const sOpts = sl
              ? { ...fdmOpts, zMid: sl.zMid, layerH: sl.h }
              : fdmOpts;
            samples.push(
              layerDetail(job, s, infill, sOpts).paths.concat(
                supportLayer(job, s, activePosts, supportStyle),
              ),
            );
          }
          cachedFdmEst = estimateFdm(
            { ...job, count: totalCount },
            samples,
            totalCount / samples.length,
            mat,
          );
          cachedFdmKey = key;
        }
        fdmEst = cachedFdmEst;
        if (settings.includeGcode) {
          const code = gcode(job, i, det.paths.concat(sups), {
            retract: fdmOpts.retract,
            cooling: fdmOpts.cooling,
            combing: true,
            partContours: contoursMM,
            fanMax: fdmOpts.fanMax,
            speedMmS: fdmOpts.speedMmS,
            zhop: fdmOpts.zhop,
            wipeMm: fdmOpts.wipeMm,
            arcFitting: fdmOpts.arcFitting,
            primeTower: fdmOpts.primeTower,
            colorSwap: swapForLayer(i, zTopMm, zPrevMm),
            bridgePaths: det.bridges,
            zTop: slab ? slab.zTop : undefined,
            layerH: slab ? slab.h : undefined,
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
        postCoords: activePosts.map((p) => ({
          X: p.X,
          Y: p.Y,
          manual: Boolean(p.manual),
        })),
        islands,
        toolChanges,
        suctionCups: cachedSuction || { count: 0, layers: [] },
        timing,
        resinEst,
        fdmEst,
        gcodePreview,
        zMm: zTopMm,
        adaptive: useAdaptive,
        index: i,
        count: totalCount,
        bounds: job.bounds,
      });
      return;
    }

    const { resin, bed } = job;
    if (exportGoo) {
      if (!resin) throw Error(".goo export is only available for Resin printers.");
      // Use compact 0.2mm/px preview scaling if huge, else 0.1mm/px.
      const scale = bed[0] * bed[1] * 100 > 2_500_000 ? 5 : 10;
      const pxW = Math.round(bed[0] * scale);
      const pxH = Math.round(bed[1] * scale);
      const canvas = new OffscreenCanvas(pxW, pxH);
      const ctx = canvas.getContext("2d");
      const aa = Boolean(settings.aa);
      const grayLayers = [];
      let bytes = 0;
      for (let i = 0; i < totalCount; i++) {
        const det = layerDetail(job, i, infill, fdmOpts);
        const supports = supportLayer(
          job,
          i,
          activePosts,
          supportStyle,
          supportStyle === "tree" ? det.walls : null,
        );
        ctx.fillStyle = "black";
        ctx.fillRect(0, 0, pxW, pxH);
        ctx.filter = aa ? "blur(0.6px)" : "none";
        ctx.beginPath();
        for (const path of det.paths) {
          path.forEach(([x, y], j) =>
            ctx[j ? "lineTo" : "moveTo"](pxW / 2 + x * scale, pxH / 2 - y * scale),
          );
          ctx.closePath();
        }
        ctx.fillStyle = "white";
        ctx.fill("evenodd");
        ctx.beginPath();
        for (const path of supports)
          path.forEach(([x, y], j) =>
            ctx[j ? "lineTo" : "moveTo"](pxW / 2 + x * scale, pxH / 2 - y * scale),
          );
        ctx.fill();
        ctx.filter = "none";
        const rgba = ctx.getImageData(0, 0, pxW, pxH).data;
        const gray = new Uint8Array(pxW * pxH);
        for (let k = 0; k < gray.length; k++) gray[k] = rgba[k * 4];
        grayLayers.push(gray);
        bytes += gray.length;
        if (bytes > 256e6)
          throw Error("Output exceeds preview memory limit. Reduce the job size.");
        if (i % 10 === 0) postMessage({ reqId, progress: i + 1 });
      }
      const goo = encodeGoo({
        printer: project?.bed || bedName,
        bed,
        step: job.step,
        layers: grayLayers,
        settings,
        resX: pxW,
        resY: pxH,
      });
      postMessage({ reqId, result: goo, format: "goo" });
      return;
    }

    const files = {},
      chunks = resin
        ? []
        : [header(project?.bed || bedName, mat, isCustomBed, fwOpts)];
    const canvas = resin ? new OffscreenCanvas(bed[0] * 10, bed[1] * 10) : null;
    const ctx = canvas?.getContext("2d");
    const aa = Boolean(settings.aa);
    let bytes = 0;
    for (let i = 0; i < totalCount; i++) {
      const slab = schedule ? schedule[i] : null;
      const zTopMm = slab ? slab.zTop : (i + 1) * job.step;
      const zPrevMm = slab ? slab.zTop - slab.h : i * job.step;
      const lOpts = slab
        ? { ...fdmOpts, zMid: slab.zMid, layerH: slab.h }
        : fdmOpts;
      const det = layerDetail(job, i, infill, lOpts),
        contoursMM = resin ? det.walls : layerContours(job, i),
        supports = supportLayer(
          job,
          i,
          activePosts,
          supportStyle,
          supportStyle === "tree" ? contoursMM : null,
        );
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
          combing: true,
          partContours: contoursMM,
          fanMax: fdmOpts.fanMax,
          speedMmS: fdmOpts.speedMmS,
          zhop: fdmOpts.zhop,
          wipeMm: fdmOpts.wipeMm,
          arcFitting: fdmOpts.arcFitting,
          primeTower: fdmOpts.primeTower,
          colorSwap: swapForLayer(i, zTopMm, zPrevMm),
          bridgePaths: det.bridges,
          zTop: slab ? slab.zTop : undefined,
          layerH: slab ? slab.h : undefined,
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
            { length: totalCount },
            (_, i) =>
              i + 1 + "," + (i < timing.base ? timing.bottom : timing.normal),
          ).join("\n") +
          "\n",
      );
    if (resin)
      files["manifest.json"] = strToU8(
        JSON.stringify({
          layers: totalCount,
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
        : chunks.join("") + footer({ ...job, count: totalCount }),
    });
  } catch (e) {
    postMessage({ reqId, error: e.message });
  }
};
