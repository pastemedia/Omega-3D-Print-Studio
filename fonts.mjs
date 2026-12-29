import { Shape, Path, Vector2 } from "three";
import ClipperLib from "clipper-lib";
import { BUILTIN_FONTS } from "./builtin-fonts.mjs";

const S = 1000; // Clipper scale per mm

function readStr(view, off, len) {
  let s = "";
  for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(off + i));
  return s;
}

function readTables(view) {
  const numTables = view.getUint16(4, false);
  const tables = {};
  for (let i = 0; i < numTables; i++) {
    const base = 12 + i * 16;
    const tag = readStr(view, base, 4);
    tables[tag] = {
      offset: view.getUint32(base + 8, false),
      length: view.getUint32(base + 12, false),
    };
  }
  return tables;
}

function readName(view, tbl) {
  if (!tbl) return "";
  const off = tbl.offset;
  const count = view.getUint16(off + 2, false);
  const strOff = off + view.getUint16(off + 4, false);
  let fallback = "";
  for (let i = 0; i < count; i++) {
    const r = off + 6 + i * 12;
    const platformID = view.getUint16(r, false);
    const nameID = view.getUint16(r + 6, false);
    if (nameID !== 4 && nameID !== 1) continue;
    const len = view.getUint16(r + 8, false);
    const pos = strOff + view.getUint16(r + 10, false);
    if (platformID === 3) {
      let s = "";
      for (let j = 0; j + 1 < len; j += 2) {
        s += String.fromCharCode(view.getUint16(pos + j, false));
      }
      if (nameID === 4 && s.trim()) return s.trim();
      if (!fallback && s.trim()) fallback = s.trim();
    } else if (platformID === 1 && !fallback) {
      const s = readStr(view, pos, len).trim();
      if (s) fallback = s;
    }
  }
  return fallback;
}

function parseCmap(view, tbl) {
  const off = tbl.offset;
  const numTables = view.getUint16(off + 2, false);
  let subOff = -1;
  let fmt = 0;
  for (let i = 0; i < numTables; i++) {
    const r = off + 4 + i * 8;
    const pid = view.getUint16(r, false);
    const eid = view.getUint16(r + 2, false);
    const sOff = off + view.getUint32(r + 4, false);
    const f = view.getUint16(sOff, false);
    if (f === 12 && (pid === 3 || pid === 0)) {
      subOff = sOff;
      fmt = 12;
      break;
    }
    if (
      f === 4 &&
      ((pid === 3 && (eid === 1 || eid === 10)) || pid === 0) &&
      subOff < 0
    ) {
      subOff = sOff;
      fmt = 4;
    }
  }
  if (subOff < 0) {
    throw Error("Unsupported TrueType cmap table (need format 4 or 12).");
  }
  if (fmt === 12) {
    const numGroups = view.getUint32(subOff + 12, false);
    const groups = [];
    for (let i = 0; i < numGroups; i++) {
      const g = subOff + 16 + i * 12;
      groups.push([
        view.getUint32(g, false),
        view.getUint32(g + 4, false),
        view.getUint32(g + 8, false),
      ]);
    }
    return (code) => {
      let lo = 0,
        hi = groups.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const [start, end, gid] = groups[mid];
        if (code < start) hi = mid - 1;
        else if (code > end) lo = mid + 1;
        else return gid + (code - start);
      }
      return 0;
    };
  }
  // Format 4
  const segCount = view.getUint16(subOff + 6, false) >> 1;
  const endOff = subOff + 14;
  const startOff = endOff + segCount * 2 + 2;
  const deltaOff = startOff + segCount * 2;
  const rangeOff = deltaOff + segCount * 2;
  const segs = [];
  for (let i = 0; i < segCount; i++) {
    segs.push({
      end: view.getUint16(endOff + i * 2, false),
      start: view.getUint16(startOff + i * 2, false),
      delta: view.getInt16(deltaOff + i * 2, false),
      idRangeOffset: view.getUint16(rangeOff + i * 2, false),
      idRangePos: rangeOff + i * 2,
    });
  }
  return (code) => {
    if (code > 0xffff) return 0;
    for (const s of segs) {
      if (code < s.start || code > s.end) continue;
      if (s.idRangeOffset === 0) return (code + s.delta) & 0xffff;
      const addr = s.idRangePos + s.idRangeOffset + (code - s.start) * 2;
      const gid = view.getUint16(addr, false);
      return gid ? (gid + s.delta) & 0xffff : 0;
    }
    return 0;
  };
}

function readGlyphContours(view, glyfOff, loca, gid, depth = 0) {
  if (depth > 6 || gid < 0 || gid + 1 >= loca.length) return [];
  const start = loca[gid];
  const end = loca[gid + 1];
  if (end <= start) return [];
  let p = glyfOff + start;
  const numContours = view.getInt16(p, false);
  p += 10; // skip header + bbox
  if (numContours === 0) return [];
  if (numContours > 0) {
    const endPts = [];
    for (let i = 0; i < numContours; i++) {
      endPts.push(view.getUint16(p, false));
      p += 2;
    }
    const instLen = view.getUint16(p, false);
    p += 2 + instLen;
    const totalPts = endPts[numContours - 1] + 1;
    const flags = [];
    while (flags.length < totalPts) {
      const f = view.getUint8(p++);
      flags.push(f);
      if (f & 8) {
        const rep = view.getUint8(p++);
        for (let r = 0; r < rep && flags.length < totalPts; r++) flags.push(f);
      }
    }
    const xs = new Array(totalPts);
    let x = 0;
    for (let i = 0; i < totalPts; i++) {
      const f = flags[i];
      if (f & 2) {
        const dx = view.getUint8(p++);
        x += f & 16 ? dx : -dx;
      } else if (!(f & 16)) {
        x += view.getInt16(p, false);
        p += 2;
      }
      xs[i] = x;
    }
    const ys = new Array(totalPts);
    let y = 0;
    for (let i = 0; i < totalPts; i++) {
      const f = flags[i];
      if (f & 4) {
        const dy = view.getUint8(p++);
        y += f & 32 ? dy : -dy;
      } else if (!(f & 32)) {
        y += view.getInt16(p, false);
        p += 2;
      }
      ys[i] = y;
    }
    const contours = [];
    let first = 0;
    for (let c = 0; c < numContours; c++) {
      const last = endPts[c];
      const pts = [];
      for (let i = first; i <= last; i++) {
        pts.push({ x: xs[i], y: ys[i], on: (flags[i] & 1) === 1 });
      }
      if (pts.length >= 2) contours.push(pts);
      first = last + 1;
    }
    return contours;
  }
  // Composite glyph
  const contours = [];
  let more = true;
  while (more) {
    const flags = view.getUint16(p, false);
    const subGid = view.getUint16(p + 2, false);
    p += 4;
    let dx = 0,
      dy = 0;
    if (flags & 2) {
      // ARGS_ARE_XY_VALUES
      if (flags & 1) {
        dx = view.getInt16(p, false);
        dy = view.getInt16(p + 2, false);
        p += 4;
      } else {
        dx = view.getInt8(p);
        dy = view.getInt8(p + 1);
        p += 2;
      }
    } else {
      // Point matching (skip indices)
      p += flags & 1 ? 4 : 2;
    }
    let a = 1,
      b = 0,
      c = 0,
      d = 1;
    if (flags & 8) {
      // WE_HAVE_A_SCALE
      a = d = view.getInt16(p, false) / 16384;
      p += 2;
    } else if (flags & 64) {
      // WE_HAVE_AN_X_AND_Y_SCALE
      a = view.getInt16(p, false) / 16384;
      d = view.getInt16(p + 2, false) / 16384;
      p += 4;
    } else if (flags & 128) {
      // WE_HAVE_A_TWO_BY_TWO
      a = view.getInt16(p, false) / 16384;
      b = view.getInt16(p + 2, false) / 16384;
      c = view.getInt16(p + 4, false) / 16384;
      d = view.getInt16(p + 6, false) / 16384;
      p += 8;
    }
    const sub = readGlyphContours(view, glyfOff, loca, subGid, depth + 1);
    for (const ct of sub) {
      contours.push(
        ct.map((pt) => ({
          x: a * pt.x + c * pt.y + dx,
          y: b * pt.x + d * pt.y + dy,
          on: pt.on,
        })),
      );
    }
    more = (flags & 32) !== 0;
  }
  return contours;
}

export function parseTTF(buffer) {
  const bytes =
    buffer instanceof Uint8Array
      ? buffer
      : new Uint8Array(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength || buffer.length);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sfnt = view.getUint32(0, false);
  if (sfnt !== 0x00010000 && sfnt !== 0x74727565 /* 'true' */) {
    throw Error("Only TrueType (.ttf) outline fonts are supported.");
  }
  const tables = readTables(view);
  for (const req of ["head", "hhea", "maxp", "hmtx", "cmap", "loca", "glyf"]) {
    if (!tables[req]) throw Error(`TrueType font is missing '${req}' table.`);
  }
  const unitsPerEm = view.getUint16(tables.head.offset + 18, false);
  const indexToLocFormat = view.getInt16(tables.head.offset + 50, false);
  const ascender = view.getInt16(tables.hhea.offset + 4, false);
  const descender = view.getInt16(tables.hhea.offset + 6, false);
  const numHMetrics = view.getUint16(tables.hhea.offset + 34, false);
  const numGlyphs = view.getUint16(tables.maxp.offset + 4, false);

  const loca = new Array(numGlyphs + 1);
  const lOff = tables.loca.offset;
  for (let i = 0; i <= numGlyphs; i++) {
    loca[i] =
      indexToLocFormat === 0
        ? view.getUint16(lOff + i * 2, false) * 2
        : view.getUint32(lOff + i * 4, false);
  }
  const getAdvance = (gid) => {
    const idx = Math.min(gid, numHMetrics - 1);
    return view.getUint16(tables.hmtx.offset + idx * 4, false);
  };
  const charToGid = parseCmap(view, tables.cmap);
  const cache = new Map();
  const name = readName(view, tables.name) || "Custom Font";
  const glyfOff = tables.glyf.offset;

  return {
    name,
    unitsPerEm,
    ascender,
    descender,
    getGlyph(ch) {
      if (cache.has(ch)) return cache.get(ch);
      const cp = ch.codePointAt(0);
      if (cp === undefined) return { adv: 0, contours: [] };
      const gid = charToGid(cp);
      const adv = getAdvance(gid);
      const contours = gid
        ? readGlyphContours(view, glyfOff, loca, gid, 0)
        : [];
      const res = { adv, contours };
      cache.set(ch, res);
      return res;
    },
  };
}

export function extractSubset(ttfFont, chars) {
  const k = 1000 / ttfFont.unitsPerEm;
  const glyphs = {};
  for (const ch of chars) {
    const g = ttfFont.getGlyph(ch);
    const encContours = g.contours.map((ct) => {
      const flat = [];
      for (const pt of ct) {
        flat.push(
          Math.round(pt.x * k),
          Math.round(pt.y * k),
          pt.on ? 1 : 0,
        );
      }
      return flat;
    });
    glyphs[ch] = [Math.round(g.adv * k), encContours];
  }
  return {
    name: ttfFont.name,
    unitsPerEm: 1000,
    ascender: Math.round(ttfFont.ascender * k),
    descender: Math.round(ttfFont.descender * k),
    glyphs,
  };
}

export function deserializeFont(data) {
  const cache = new Map();
  return {
    name: data.name,
    unitsPerEm: data.unitsPerEm,
    ascender: data.ascender,
    descender: data.descender,
    getGlyph(ch) {
      if (cache.has(ch)) return cache.get(ch);
      const entry = data.glyphs[ch];
      if (!entry) return { adv: Math.round(data.unitsPerEm * 0.5), contours: [] };
      const [adv, rawContours] = entry;
      const contours = rawContours.map((flat) => {
        const pts = [];
        for (let i = 0; i < flat.length; i += 3) {
          pts.push({ x: flat[i], y: flat[i + 1], on: flat[i + 2] === 1 });
        }
        return pts;
      });
      const res = { adv, contours };
      cache.set(ch, res);
      return res;
    },
  };
}

const builtinCache = new Map();
export function getBuiltinFont(key = "sans") {
  const id = BUILTIN_FONTS[key] ? key : "sans";
  if (!builtinCache.has(id)) {
    builtinCache.set(id, deserializeFont(BUILTIN_FONTS[id]));
  }
  return builtinCache.get(id);
}

export function contourToPoly(pts, scale, ox = 0, oy = 0, steps = 6) {
  if (!pts || pts.length < 2) return [];
  // Expand implied on-curve midpoints between consecutive off-curve points.
  const expanded = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    expanded.push(a);
    if (!a.on && !b.on) {
      expanded.push({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, on: true });
    }
  }
  // Rotate so index 0 is on-curve.
  const startIdx = expanded.findIndex((p) => p.on);
  if (startIdx < 0) return [];
  const ring = expanded.slice(startIdx).concat(expanded.slice(0, startIdx));
  const out = [];
  const push = (px, py) => {
    const x = px * scale + ox;
    const y = py * scale + oy;
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(x - prev.x, y - prev.y) >= 0.005) {
      out.push({ x, y });
    }
  };
  let i = 0;
  const m = ring.length;
  while (i < m) {
    const p0 = ring[i];
    const p1 = ring[(i + 1) % m];
    if (p1.on) {
      push(p0.x, p0.y);
      i += 1;
    } else {
      const p2 = ring[(i + 2) % m];
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const mt = 1 - t;
        push(
          mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
          mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
        );
      }
      i += 2;
    }
  }
  if (
    out.length > 2 &&
    Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <
      0.005
  ) {
    out.pop();
  }
  return out;
}

function nodeToShape(node, out) {
  const path = node.Contour();
  if (path.length >= 3) {
    const vecs = path.map((p) => new Vector2(p.X / S, p.Y / S));
    const shape = new Shape(vecs);
    const children = node.Childs();
    for (const holeNode of children) {
      const hp = holeNode.Contour();
      if (hp.length >= 3) {
        const hole = new Path(hp.map((p) => new Vector2(p.X / S, p.Y / S)));
        shape.holes.push(hole);
      }
      // Nested islands inside holes (e.g. concentric emblem glyphs)
      for (const grand of holeNode.Childs()) {
        nodeToShape(grand, out);
      }
    }
    out.push(shape);
  }
}

export function glyphToShapes(glyph, scale, ox = 0, oy = 0, steps = 6) {
  if (!glyph?.contours?.length) return [];
  const subj = [];
  for (const ct of glyph.contours) {
    const poly = contourToPoly(ct, scale, ox, oy, steps);
    if (poly.length < 3) continue;
    subj.push(
      poly.map((p) => ({
        X: Math.round(p.x * S),
        Y: Math.round(p.y * S),
      })),
    );
  }
  if (!subj.length) return [];
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(
    ClipperLib.ClipType.ctUnion,
    tree,
    ClipperLib.PolyFillType.pftEvenOdd,
    ClipperLib.PolyFillType.pftEvenOdd,
  );
  const shapes = [];
  for (const top of tree.Childs()) {
    nodeToShape(top, shapes);
  }
  return shapes;
}
