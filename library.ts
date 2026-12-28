import { catalog, matching } from "./catalog.mjs";
import { Box3 } from "three";
const $ = (id: string) => document.getElementById(id) as any;
export function printerLibrary(objects, choose) {
  const dialog = $("library"),
    query = $("findPreset"),
    vendor = $("vendorFilter"),
    fit = $("fitPreset"),
    list = $("presetList");
  for (const name of [
    ...new Set(Array.from(catalog.values(), (p) => p.vendor)),
  ].sort())
    vendor.add(new Option(name, name));
  let bounds;
  function describe() {
    const p = catalog.get(list.value);
    $("usePreset").disabled = !p;
    $("presetInfo").textContent = p
      ? [
          p.name,
          p.model + " · " + p.source + ".ini v" + p.version,
          "XY minimum (" +
            p.x +
            ", " +
            p.y +
            ") mm · Nozzles " +
            p.nozzles.join(", ") +
            " mm",
        ].join(" — ")
      : "Try a different model, vendor or nozzle.";
  }
  function filter() {
    const previous = list.value;
    const rows = matching(
      query.value,
      vendor.value,
      fit.checked ? bounds : null,
    );
    list.replaceChildren(
      ...rows.map(
        (p) =>
          new Option(
            p.name + "   ·   " + p.bed.slice(0, 3).join(" × ") + " mm",
            p.id,
          ),
      ),
    );
    list.selectedIndex = Math.max(
      0,
      rows.findIndex((p) => p.id === previous),
    );
    $("presetCount").textContent =
      rows.length +
      " presets · " +
      new Set(rows.map((p) => p.source + "/" + p.model)).size +
      " model IDs";
    describe();
  }
  list.onchange = describe;
  query.oninput = vendor.onchange = fit.onchange = filter;
  $("browsePrinters").onclick = () => {
    bounds = objects.children.length
      ? new Box3().setFromObject(objects, true)
      : null;
    fit.disabled = !bounds;
    if (!bounds) fit.checked = false;
    filter();
    dialog.showModal();
    query.focus();
  };
  $("closeLibrary").onclick = () => dialog.close();
  $("usePreset").onclick = () => {
    if (catalog.has(list.value)) {
      choose(list.value);
      dialog.close();
    }
  };
}
