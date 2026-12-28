const $ = (id: string) => document.getElementById(id) as any;
const palette = ["#56e3c6", "#f7ab58", "#b993ff", "#ff7597", "#63b5ff"];
export function showReview(bridge, report, bed, download) {
  const dialog = $("paths"),
    canvas = $("pathCanvas"),
    ctx = canvas.getContext("2d"),
    slider = $("pathLayer"),
    progress = $("pathProgress"),
    status = $("pathStatus");
  const summary = report.path;
  const [w, d] = bed;
  const flow = $("pathFlow"),
    plot = $("flowPlot");
  const rateColor = (rate, t) => {
    if (rate < 0) return "#a6aebf";
    const limit = summary.flow[t].limit;
    if (limit && rate > limit * 1.01) return "#ff4057";
    const fraction = Math.min(1, rate / (summary.peakFlow || 1));
    return "hsl(" + (210 - 170 * fraction) + " 88% 62%)";
  };
  // Keep isolated violations visible even when several layers share a pixel.
  const bins = Array.from({ length: Math.min(900, summary.layers) }, () => ({
    peak: -1,
    over: 0,
    tool: null,
    index: 0,
  }));
  summary.flowLayers.forEach((row, i) => {
    const bin = bins[Math.floor((i * bins.length) / summary.layers)];
    if (row.peak > bin.peak) {
      bin.peak = row.peak;
      bin.tool = row.tool;
      if (!bin.over) bin.index = i;
    }
    if (row.over && !bin.over) {
      bin.over = row.over;
      bin.index = i;
    }
  });
  function chart() {
    const c = plot.getContext("2d"),
      rows = summary.flowLayers;
    c.fillStyle = "#101722";
    c.fillRect(0, 0, 900, 92);
    for (let i = 0; i < bins.length; i++) {
      const r = bins[i],
        height = Math.max(2, (r.peak / (summary.peakFlow || 1)) * 82);
      c.fillStyle = r.over
        ? "#ff4057"
        : r.tool === null
          ? "#a6aebf"
          : rateColor(r.peak, r.tool);
      c.fillRect(
        (i * 900) / bins.length,
        90 - height,
        Math.max(1, 900 / bins.length - 1),
        height,
      );
    }
    c.fillStyle = "white";
    c.fillRect(((frame.number - 0.5) * 900) / rows.length - 1, 0, 2, 92);
    const row = rows[frame.number - 1];
    $("flowReadout").textContent =
      (row.line === null
        ? "No measured extrusion"
        : "Layer peak " +
          row.peak.toFixed(2) +
          " mm³/s · T" +
          row.tool +
          " · line " +
          row.line) +
      " · " +
      row.over +
      " over limit · " +
      row.unknown +
      " unknown" +
      (row.firstOver ? " · First flagged line " + row.firstOver : "");
  }
  function jump(n) {
    slider.value = n;
    progress.value = 100;
    load();
  }
  plot.onclick = (e) =>
    jump(
      bins[
        Math.min(
          bins.length - 1,
          Math.floor((e.offsetX * bins.length) / plot.clientWidth),
        )
      ].index + 1,
    );
  const review = summary.nozzleReview,
    crossings = review?.hits ?? [];
  let active = -1;
  $("nozzleIssues").hidden = !crossings.length && !review?.limited;
  $("nextNozzle").disabled = $("nozzleCsv").disabled = !crossings.length;
  $("nozzleStatus").textContent =
    (review?.limited ? "Incomplete check · " : "") +
    crossings.length +
    " flagged moves · Upload held";
  $("nextNozzle").onclick = () => {
    active = (active + 1) % crossings.length;
    const h = crossings[active];
    $("pathTravel").checked = true;
    $("pathFit").checked = false;
    $("nozzleStatus").textContent =
      (review.limited ? "Partial · " : "") +
      (active + 1) +
      " / " +
      crossings.length +
      (h.arc ? " · Approximate arc" : "") +
      (h.deposit ? "\nExtrude L" : "\nTravel L") +
      h.layer +
      " · line " +
      h.line +
      " · Z " +
      h.tip.toFixed(3) +
      "\nPrint L" +
      h.sourceLayer +
      " · line " +
      h.source +
      " · Z " +
      h.printed.toFixed(3) +
      "\nX " +
      h.x.toFixed(2) +
      " · Y " +
      h.y.toFixed(2) +
      " mm" +
      (h.separation === undefined
        ? ""
        : "\nXY offset " +
          h.separation.toFixed(3) +
          " mm\nNozzle Ø " +
          h.diameter +
          " · Line " +
          h.width.toFixed(3) +
          " mm" +
          (h.estimated ? " (estimated)" : "") +
          (h.head
            ? "\nHead R " +
              h.head.radius +
              " · underside +" +
              h.head.height +
              " mm"
            : ""));
    jump(h.layer);
  };
  $("nozzleCsv").onclick = () =>
    download(
      "nozzle.csv",
      [
        "move_layer,move_line,extrusion_layer,extrusion_line,x_mm,y_mm,tip_z_mm,printed_z_mm,arc_approximation,partial,xy_offset_mm,nozzle_diameter_mm,bead_width_mm,estimated_width,head_radius_mm,underside_offset_mm,move_kind",
        ...crossings.map((h) =>
          [
            h.layer,
            h.line,
            h.sourceLayer,
            h.source,
            h.x,
            h.y,
            h.tip,
            h.printed,
            h.arc,
            review.limited,
            h.separation,
            h.diameter,
            h.width,
            h.estimated,
            h.head?.radius,
            h.head?.height,
            h.deposit ? "extrusion" : "travel",
          ].join(","),
        ),
      ].join("\r\n") + "\r\n",
    );
  const flagged = summary.flowLayers.flatMap((row, i) =>
    row.over ? [i + 1] : [],
  );
  $("nextFlow").disabled = !flagged.length;
  $("nextFlow").onclick = () =>
    jump(flagged.find((n) => n > slider.valueAsNumber) ?? flagged[0]);
  $("peakLayer").disabled = !summary.peakLayer;
  $("peakLayer").onclick = () => jump(summary.peakLayer);
  $("flowSave").onclick = () =>
    download(
      "flow.csv",
      [
        "layer,peak_mm3_s,tool,gcode_line,moves_over_limit,unknown_moves,first_flagged_line,peak_tool_limit_mm3_s",
        ...summary.flowLayers.map((r, i) =>
          [
            i + 1,
            r.line === null ? "" : r.peak,
            r.tool,
            r.line,
            r.over,
            r.unknown,
            r.firstOver,
            r.tool === null ? "" : summary.flow[r.tool].limit,
          ].join(","),
        ),
      ].join("\n"),
    );
  $("flowTools").textContent = summary.flow
    .filter((t) => t.moves)
    .map(
      (t) =>
        "T" +
        t.tool +
        " · " +
        (t.unknown === t.moves ? "unknown" : t.peak.toFixed(2) + " peak") +
        " · " +
        (t.limit ? t.limit + " limit" : "no limit"),
    )
    .join("\n");
  $("flowLegend").textContent =
    "0 – " +
    summary.peakFlow.toFixed(2) +
    " mm³/s · Red >101% of limit · Grey unknown · White ring marks layer peak";
  flow.checked = false;
  flow.onchange = () => {
    $("flowKey").hidden = $("flowDetails").hidden = !flow.checked;
    $("toolKey").hidden = flow.checked;
    $("pathCurves").disabled = flow.checked || !summary.arcs;
    draw();
  };
  let frame,
    serial = 0;
  function draw() {
    ctx.fillStyle = "#101722";
    ctx.fillRect(0, 0, 900, 740);
    if (!frame) {
      $("flowReadout").textContent = "";
      return;
    }
    if (flow.checked) chart();
    const a = frame.segments,
      n = Math.floor((progress.valueAsNumber * a.length) / 600) * 6;
    let minX = 0,
      minY = 0,
      maxX = w,
      maxY = d;
    const fit = $("pathFit").checked;
    if (fit) {
      minX = w;
      minY = d;
      maxX = maxY = 0;
      for (let i = 0; i < a.length; i += 6) {
        if (a[i + 4] < 0) continue;
        minX = Math.min(minX, a[i], a[i + 2]);
        minY = Math.min(minY, a[i + 1], a[i + 3]);
        maxX = Math.max(maxX, a[i], a[i + 2]);
        maxY = Math.max(maxY, a[i + 1], a[i + 3]);
      }
      if (minX > maxX) {
        minX = minY = 0;
        maxX = w;
        maxY = d;
      }
    }
    const scale = Math.min(
      840 / Math.max(2, maxX - minX),
      680 / Math.max(2, maxY - minY),
    );
    ctx.save();
    ctx.translate(450, 370);
    ctx.scale(scale, -scale);
    ctx.translate(-(minX + maxX) / 2, -(minY + maxY) / 2);
    ctx.lineWidth = 1 / scale;
    ctx.strokeStyle = "#253345";
    ctx.beginPath();
    for (let i = 0; i <= w; i += 10) {
      ctx.moveTo(i, 0);
      ctx.lineTo(i, d);
    }
    for (let j = 0; j <= d; j += 10) {
      ctx.moveTo(0, j);
      ctx.lineTo(w, j);
    }
    ctx.stroke();
    ctx.strokeStyle = "#63768b";
    ctx.strokeRect(0, 0, w, d);
    const tools = new Set<number>();
    let peak = 0;
    const highlight = $("pathCurves").checked;
    for (let i = 0; i < n; i += 6) {
      const t = a[i + 4];
      if (t < 0 && !$("pathTravel").checked) continue;
      if (t >= 0) tools.add(t);
      peak = Math.max(peak, a[i + 5]);
      ctx.strokeStyle =
        flow.checked && t >= 0
          ? rateColor(frame.rates[i / 6], t)
          : !flow.checked && highlight && frame.curved[i / 6]
            ? t < 0
              ? "#ff91ce99"
              : "#ff91ce"
            : t < 0
              ? "#9bb3ce77"
              : palette[t];
      ctx.lineWidth = (t < 0 ? 1.2 : 2) / scale;
      ctx.beginPath();
      ctx.moveTo(a[i], a[i + 1]);
      ctx.lineTo(a[i + 2], a[i + 3]);
      ctx.stroke();
    }
    if (flow.checked && frame.peakIndex >= 0 && frame.peakIndex < n) {
      const i = frame.peakIndex;
      ctx.beginPath();
      ctx.arc(a[i], a[i + 1], 11 / scale, 0, 2 * Math.PI);
      ctx.strokeStyle = "#161621";
      ctx.lineWidth = 6 / scale;
      ctx.stroke();
      ctx.strokeStyle = "white";
      ctx.lineWidth = 3 / scale;
      ctx.stroke();
    }
    if (n) {
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(a[n - 4], a[n - 3], 5 / scale, 0, 2 * Math.PI);
      ctx.fill();
    }
    const hit = crossings[active];
    if (hit?.layer === frame.number && progress.valueAsNumber === 100) {
      ctx.beginPath();
      ctx.arc(hit.x, hit.y, 12 / scale, 0, 2 * Math.PI);
      ctx.strokeStyle = "#140b14";
      ctx.lineWidth = 7 / scale;
      ctx.stroke();
      ctx.strokeStyle = "#ff5959";
      ctx.lineWidth = 4 / scale;
      ctx.stroke();
    }
    ctx.restore();
    $("toolKey").replaceChildren(
      ...Array.from(tools, (t) => {
        const item = document.createElement("b");
        item.textContent = "● T" + t + "  ";
        item.style.color = palette[t];
        return item;
      }),
    );
    status.textContent =
      "Layer " +
      frame.number +
      " / " +
      summary.layers +
      " · Z " +
      (frame.z ?? "—") +
      " mm · " +
      n / 6 +
      " / " +
      a.length / 6 +
      " segments · Peak shown " +
      Math.round(peak / 60) +
      " mm/s";
    if (report.flowTrial?.kind === "pressure") {
      const trial = report.flowTrial;
      const band = trial.bands.find(
        (b) => frame.number >= b.first && frame.number <= b.last,
      );
      status.textContent += " · M572 S" + (band?.value ?? trial.base);
    } else if (report.flowTrial?.kind === "temperature") {
      const band = report.flowTrial.bands.find(
        (b) => frame.number >= b.first && frame.number <= b.last,
      );
      status.textContent += band
        ? " · Target " + band.target + " °C"
        : " · Base · Profile temperatures";
    }
  }
  async function load() {
    const id = ++serial;
    frame = null;
    draw();
    $("toolKey").replaceChildren();
    status.textContent = "Reading layer…";
    try {
      const data = await bridge.layer(slider.valueAsNumber);
      if (id !== serial || !dialog.open) return;
      if (data.error) throw Error(data.error);
      frame = data;
      draw();
    } catch (err) {
      if (id === serial) status.textContent = err.message;
    }
  }
  slider.min = 1;
  slider.max = summary.layers;
  slider.value = 1;
  progress.value = 100;
  $("pathFit").checked = true;
  $("pathTravel").checked = false;
  $("pathCurves").checked = false;
  $("pathCurves").disabled = !summary.arcs;
  $("pathCurves").onchange = draw;
  $("pathTotals").textContent =
    summary.arcs +
    " arcs · XY · " +
    (summary.print / 1000).toFixed(2) +
    " m extruding · " +
    (summary.travel / 1000).toFixed(2) +
    " m travel";
  $("pathModel").textContent = summary.modelBounds
    ? "Model paths · X × Y × top Z ≈ " +
      summary.modelBounds.sizeMm.map((n) => n.toFixed(2)).join(" × ") +
      " mm"
    : "Model path dimensions unavailable";
  $("pathHeat").textContent =
    "Peak targets · nozzle " +
    summary.nozzle +
    " °C · bed " +
    summary.bed +
    " °C";
  $("pathWarnings").textContent = report.warnings.join("\n");
  progress.oninput = $("pathFit").onchange = $("pathTravel").onchange = draw;
  slider.oninput = load;
  $("pathClose").onclick = () => dialog.close();
  dialog.onclose = () => {
    serial++;
    frame = null;
  };
  dialog.showModal();
  flow.onchange();
  load();
}
