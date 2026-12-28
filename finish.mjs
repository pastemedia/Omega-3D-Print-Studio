// Finish data belongs to visualization only. The slicer uses body.color.
export const finishes = {
  "Satin PLA": [0.48, 0, 0.12],
  "Matte PLA": [0.83, 0, 0],
  "Silk PLA": [0.28, 0.45, 0.24],
  "Gloss PETG": [0.2, 0, 0.65],
  "Polished resin": [0.12, 0, 0.95],
  Rubber: [0.95, 0, 0.03],
  "Satin alloy": [0.36, 0.96, 0.12],
  "Polished metal": [0.16, 1, 0.08],
};
export function finishOK(f) {
  return (
    f === undefined ||
    (!!f &&
      Object.keys(f).length === 5 &&
      typeof f.name === "string" &&
      Object.hasOwn(finishes, f.name) &&
      [f.roughness, f.metalness, f.coat].every(
        (v) => Number.isFinite(v) && v >= 0 && v <= 1,
      ) &&
      [0, 0.1, 0.2, 0.3].includes(f.layer))
  );
}
export function preset(name = "Satin PLA") {
  const [roughness, metalness, coat] = finishes[name];
  return { name, roughness, metalness, coat, layer: 0 };
}
