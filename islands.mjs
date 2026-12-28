import { inflateSync } from "node:zlib";

// Only non-interlaced, 8-bit grayscale masks already checked by verifyLayers.
export function decodeMask(png, width, height) {
  if (png[26] || png[27] || png[28]) throw Error("Unsupported PNG encoding.");
  const blocks = [];
  for (let p = 8; p + 12 <= png.length; ) {
    const size = png.readUInt32BE(p);
    if (p + size + 12 > png.length) throw Error("Invalid PNG block.");
    if (png.toString("ascii", p + 4, p + 8) === "IDAT")
      blocks.push(png.subarray(p + 8, p + 8 + size));
    p += size + 12;
  }
  const length = (width + 1) * height;
  const raw = inflateSync(Buffer.concat(blocks), { maxOutputLength: length });
  if (raw.length !== length) throw Error("Unexpected mask length.");
  const out = Buffer.allocUnsafe(width * height);
  let src = 0,
    dst = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    if (filter === 0) {
      raw.copy(out, dst, src, src + width);
      src += width;
      dst += width;
      continue;
    }
    if (filter > 4) throw Error("Invalid PNG row filter.");
    for (let x = 0; x < width; x++) {
      const a = x ? out[dst - 1] : 0,
        b = y ? out[dst - width] : 0,
        c = y && x ? out[dst - width - 1] : 0;
      let prediction;
      if (filter === 1) prediction = a;
      else if (filter === 2) prediction = b;
      else if (filter === 3) prediction = (a + b) >> 1;
      else {
        const pa = Math.abs(b - c),
          pb = Math.abs(a - c),
          pc = Math.abs(a + b - 2 * c);
        prediction = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst++] = raw[src++] + prediction;
    }
  }
  return out;
}

// Compress foreground pixels into horizontal runs. Adjacent rows sharing an
// edge belong to the same component. A diagonal touch alone is insufficient.
export function components(mask, below, width, height, bounds) {
  if (mask.length !== width * height || (below && below.length !== mask.length))
    throw Error("Mask dimensions disagree.");
  const runs = [];
  function root(i) {
    while (runs[i].parent !== i) {
      runs[i].parent = runs[runs[i].parent].parent;
      i = runs[i].parent;
    }
    return i;
  }
  let prev = 0;
  for (let y = 0; y < height; y++) {
    const offset = y * width,
      first = runs.length;
    let cursor = prev;
    for (let x = 0; x < width; ) {
      if (mask[offset + x] < 128) {
        x++;
        continue;
      }
      const left = x;
      let contact = !below;
      while (x < width && mask[offset + x] >= 128) {
        if (!contact && below[offset + x] >= 128) contact = true;
        x++;
      }
      const right = x - 1,
        id = runs.length;
      if (id >= 250000)
        throw Error("Layer too fragmented for island analysis.");
      if (bounds) {
        bounds.left = Math.min(bounds.left, left);
        bounds.right = Math.max(bounds.right, right);
        bounds.first = Math.min(bounds.first, y);
        bounds.last = y;
      }
      runs.push({ left, right, y, contact, parent: id });
      while (cursor < first && runs[cursor].right < left) cursor++;
      for (let j = cursor; j < first && runs[j].left <= right; j++)
        runs[root(j)].parent = id;
    }
    prev = first;
  }
  const groups = new Map();
  for (let i = 0; i < runs.length; i++) {
    const { left, right, y, contact } = runs[i],
      id = root(i);
    if (!groups.has(id))
      groups.set(id, { x: left, y, pixels: 0, contact: false });
    const g = groups.get(id);
    g.contact ||= contact;
    g.pixels += right - left + 1;
  }
  return [...groups.values()];
}

export function islandScan(spec, step, elevationMm = 0) {
  const w = spec.pixels,
    h = 2560,
    pitch = spec.width / h;
  let previous,
    lastPNG,
    layer = 0,
    empty = false;
  const result = {
    count: 0,
    blank: 0,
    rows: [],
    affected: 0,
    maskSizeMm: null,
    elevationMm,
  };
  // Portrait PNG rows span printer X. Columns span Y. Include full pixel cells.
  const span = { first: h, last: -1, left: w, right: -1 };
  let current;
  function include() {
    if (empty || layer * step <= elevationMm + 1e-9) return;
    span.left = Math.min(span.left, current.left);
    span.right = Math.max(span.right, current.right);
    span.first = Math.min(span.first, current.first);
    span.last = Math.max(span.last, current.last);
    result.maskSizeMm = [
      (span.last - span.first + 1) * pitch,
      (span.right - span.left + 1) * pitch,
    ];
  }
  function add(png) {
    layer++;
    if (lastPNG?.equals(png)) {
      if (empty) result.blank++;
      // A repeated mask can cross the first model layer above a pad.
      if (layer === Math.floor(elevationMm / step + 1e-9) + 1) include();
      return;
    }
    const mask = decodeMask(png, w, h);
    current = { first: h, last: -1, left: w, right: -1 };
    const regions = components(mask, previous, w, h, current);
    empty = !regions.length;
    include();
    if (empty) result.blank++;
    let affected = false;
    for (const r of regions) {
      if (r.contact) continue;
      affected = true;
      result.count++;
      if (result.rows.length < 10000)
        result.rows.push({
          layer,
          z: layer * step,
          x: (h / 2 - r.y - 0.5) * pitch,
          y: (r.x + 0.5 - w / 2) * pitch,
          pixels: r.pixels,
          area: r.pixels * pitch * pitch,
        });
    }
    if (affected) result.affected++;
    previous = mask;
    lastPNG = png;
  }
  return { add, result };
}
