const $ = (id: string) => document.getElementById(id) as any;
const palette = ["#56e3c6", "#f7ab58", "#b993ff", "#ff7597", "#63b5ff"];
export function showReview(bridge, report, bed) {
  const dialog = $("paths"),
    canvas = $("pathCanvas"),
    ctx = canvas.getContext("2d"),
    slider = $("pathLayer"),
    progress = $("pathProgress"),
    status = $("pathStatus");
  const summary = report.path;
  const [w, d] = bed;
  let frame,
    serial = 0;
  function draw() {
    ctx.fillStyle = "#101722";
    ctx.fillRect(0, 0, 900, 740);
    if (!frame) return;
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
        highlight && frame.curved[i / 6]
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
    if (n) {
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(a[n - 4], a[n - 3], 5 / scale, 0, 2 * Math.PI);
      ctx.fill();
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
  load();
}
