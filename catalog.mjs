import data from "./printer-data.mjs";
export const catalog = new Map(
  data.map(([source, name, vendor, model, w, d, h, x, y, nozzles, version]) => {
    const id = source + " / " + name;
    return [
      id,
      {
        id,
        name,
        vendor,
        model,
        source,
        version,
        nozzles,
        x,
        y,
        bed: [w, d, h, "FDM"],
        search: [source, name, vendor, model, ...nozzles]
          .join(" ")
          .toLowerCase(),
      },
    ];
  }),
);
export function matching(query, vendor, bounds) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return Array.from(catalog.values()).filter((p) => {
    const [w, d, h] = p.bed;
    return (
      (!vendor || vendor === p.vendor) &&
      words.every((word) => p.search.includes(word)) &&
      (!bounds ||
        (bounds.min.z >= -0.001 &&
          bounds.max.z <= h + 0.001 &&
          Math.max(-bounds.min.x, bounds.max.x) <= w / 2 + 0.001 &&
          Math.max(-bounds.min.y, bounds.max.y) <= d / 2 + 0.001))
    );
  });
}
