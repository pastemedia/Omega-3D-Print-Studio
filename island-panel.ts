const $ = (id: string) => document.getElementById(id) as any;
export function showIslands(scan?, download?) {
  const panel = $("islandPanel"),
    list = $("islandTable"),
    save = $("islandCSV");
  panel.hidden = !scan;
  list.replaceChildren();
  save.onclick = null;
  if (!scan) return;
  const warning = scan.count > 0 || scan.blank > 0;
  panel.classList.toggle("warn", warning);
  const quantity = (n, label) => n + " " + label + (n === 1 ? "" : "s");
  $("islandSummary").textContent =
    quantity(scan.count, "island candidate") +
    " across " +
    quantity(scan.affected, "layer") +
    " · " +
    quantity(scan.blank, "blank layer") +
    (scan.maskSizeMm
      ? " · Mask X × Y" +
        (scan.elevationMm ? " above " + scan.elevationMm + " mm" : "") +
        " ≈ " +
        scan.maskSizeMm.map((v) => v.toFixed(2)).join(" × ") +
        " mm"
      : "");
  $("islandAdvice").textContent =
    (warning ? "Review supports and orientation before printing. " : "") +
    "Pixels at least 50% bright are connected along edges. A single pixel of overlap with the layer below counts as contact. This check cannot confirm attachment strength.";
  const heading = ["Layer", "Z mm", "X mm", "Y mm", "Area mm²", "Pixels"];
  const rows = scan.rows.map((r) => [
    r.layer,
    r.z.toFixed(3),
    r.x.toFixed(3),
    r.y.toFixed(3),
    r.area.toFixed(5),
    r.pixels,
  ]);
  save.hidden = !rows.length;
  $("islandList").hidden = !rows.length;
  if (!rows.length) return;
  const table = document.createElement("table");
  for (const [index, values] of [heading, ...rows.slice(0, 100)].entries()) {
    const row = table.insertRow();
    for (const value of values) {
      const cell = document.createElement(index ? "td" : "th");
      cell.textContent = String(value);
      row.append(cell);
    }
  }
  list.append(table);
  $("islandLimit").textContent =
    "XY marks one pixel in each region. Showing " +
    Math.min(100, rows.length) +
    " of " +
    scan.count +
    ". CSV includes " +
    rows.length +
    ".";
  save.onclick = () =>
    download(
      "islands.csv",
      [["layer", "z_mm", "x_mm", "y_mm", "area_mm2", "pixels"], ...rows]
        .map((row) => row.join(","))
        .join("\n"),
    );
}
