import { part, packMesh, valid } from "./model.mjs";

const round3 = (n) => Math.round(n * 1000) / 1000 || 0;

function sampleBilinear(gray, w, h, u, v) {
  const fx = Math.max(0, Math.min(w - 1, u * (w - 1)));
  const fy = Math.max(0, Math.min(h - 1, v * (h - 1)));
  const x0 = Math.floor(fx),
    y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1),
    y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0,
    ty = fy - y0;
  const g00 = gray[y0 * w + x0];
  const g10 = gray[y0 * w + x1];
  const g01 = gray[y1 * w + x0];
  const g11 = gray[y1 * w + x1];
  const top = g00 + (g10 - g00) * tx;
  const bot = g01 + (g11 - g01) * tx;
  return (top + (bot - top) * ty) / 255;
}

function smoothField(field, nx, ny) {
  const out = new Float32Array(field.length);
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      let sum = 0,
        wSum = 0;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj > ny) continue;
        const wy = dj === 0 ? 2 : 1;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if (ii < 0 || ii > nx) continue;
          const wt = wy * (di === 0 ? 2 : 1);
          sum += field[jj * (nx + 1) + ii] * wt;
          wSum += wt;
        }
      }
      out[j * (nx + 1) + i] = sum / wSum;
    }
  }
  return out;
}

export function createReliefSolid({
  gray,
  imgW,
  imgH,
  widthMm = 80,
  baseMm = 0.8,
  reliefMm = 2.6,
  mode = "lithophane",
  shape = "flat",
  borderMm = 2,
  resolution = 100,
  smooth = true,
  color = "#e8e4d8",
  name = "Relief",
}) {
  if (!gray || !imgW || !imgH || gray.length !== imgW * imgH) {
    throw Error("Invalid grayscale image data.");
  }
  if (!Number.isFinite(widthMm) || widthMm < 15 || widthMm > 240) {
    throw Error("Width must be between 15 and 240 mm.");
  }
  if (!Number.isFinite(baseMm) || baseMm < 0.4 || baseMm > 10) {
    throw Error("Min wall thickness must be between 0.4 and 10 mm.");
  }
  if (!Number.isFinite(reliefMm) || reliefMm < 0.2 || reliefMm > 15) {
    throw Error("Relief depth must be between 0.2 and 15 mm.");
  }
  if (!Number.isFinite(borderMm) || borderMm < 0 || borderMm > 10) {
    throw Error("Border width must be between 0 and 10 mm.");
  }
  if (!["lithophane", "relief"].includes(mode)) {
    throw Error("Unknown relief mode.");
  }
  if (!["flat", "curved", "medallion"].includes(shape)) {
    throw Error("Unknown relief shape.");
  }
  const res = Math.max(30, Math.min(140, Math.round(Number(resolution) || 100)));
  const isLitho = mode === "lithophane";
  const maxThick = baseMm + reliefMm;

  let vertices, faces;

  if (shape === "medallion") {
    const nr = Math.min(48, Math.max(16, Math.round(res * 0.48)));
    const nt = 96;
    const outerR = widthMm * 0.5;
    const rimStart = Math.max(0, outerR - borderMm);
    const totalV = 2 + nr * nt * 2;
    const totalF = nt * 4 + (nr - 1) * nt * 4;
    vertices = new Float32Array(totalV * 3);
    faces = new Uint32Array(totalF * 3);

    const sampleThickAt = (xMm, yMm) => {
      const r = Math.hypot(xMm, yMm);
      if (borderMm > 0 && r >= rimStart) return maxThick;
      const u = 0.5 + xMm / widthMm;
      const v = 0.5 - yMm / widthMm;
      const lum = sampleBilinear(gray, imgW, imgH, u, v);
      return baseMm + (isLitho ? 1 - lum : lum) * reliefMm;
    };

    // Index layout: 0 = top center, 1 = bottom center
    // topRing(ri, ti) = 2 + (ri - 1) * nt + ti   (ri = 1..nr)
    // botRing(ri, ti) = 2 + nr * nt + (ri - 1) * nt + ti
    const topIdx = (ri, ti) => 2 + (ri - 1) * nt + ti;
    const botIdx = (ri, ti) => 2 + nr * nt + (ri - 1) * nt + ti;

    const cThick = sampleThickAt(0, 0);
    vertices[0] = 0;
    vertices[1] = 0;
    vertices[2] = cThick;
    vertices[3] = 0;
    vertices[4] = 0;
    vertices[5] = 0;

    for (let ri = 1; ri <= nr; ri++) {
      const r = (ri / nr) * outerR;
      for (let ti = 0; ti < nt; ti++) {
        const ang = (ti * 2 * Math.PI) / nt;
        const x = r * Math.cos(ang);
        const y = r * Math.sin(ang);
        const t = sampleThickAt(x, y);
        const ti3 = topIdx(ri, ti) * 3;
        vertices[ti3] = x;
        vertices[ti3 + 1] = y;
        vertices[ti3 + 2] = t;
        const bi3 = botIdx(ri, ti) * 3;
        vertices[bi3] = x;
        vertices[bi3 + 1] = y;
        vertices[bi3 + 2] = 0;
      }
    }

    let fp = 0;
    const tri = (a, b, c) => {
      faces[fp++] = a;
      faces[fp++] = b;
      faces[fp++] = c;
    };
    // Center fans (top: +Z normal CCW; bottom: -Z normal CW viewed from +Z)
    for (let ti = 0; ti < nt; ti++) {
      const tn = (ti + 1) % nt;
      tri(0, topIdx(1, ti), topIdx(1, tn));
      tri(1, botIdx(1, tn), botIdx(1, ti));
    }
    // Annular rings
    for (let ri = 1; ri < nr; ri++) {
      for (let ti = 0; ti < nt; ti++) {
        const tn = (ti + 1) % nt;
        // Top (+Z)
        const a = topIdx(ri, ti),
          b = topIdx(ri + 1, ti),
          c = topIdx(ri + 1, tn),
          d = topIdx(ri, tn);
        tri(a, b, c);
        tri(a, c, d);
        // Bottom (-Z)
        const ba = botIdx(ri, ti),
          bb = botIdx(ri + 1, ti),
          bc = botIdx(ri + 1, tn),
          bd = botIdx(ri, tn);
        tri(ba, bc, bb);
        tri(ba, bd, bc);
      }
    }
    // Outer cylindrical rim wall
    for (let ti = 0; ti < nt; ti++) {
      const tn = (ti + 1) % nt;
      const b0 = botIdx(nr, ti),
        b1 = botIdx(nr, tn),
        t1 = topIdx(nr, tn),
        t0 = topIdx(nr, ti);
      tri(b0, b1, t1);
      tri(b0, t1, t0);
    }
  } else {
    // "flat" or "curved" rectangular grid
    const aspect = imgH / imgW;
    let nx, ny;
    if (aspect <= 1) {
      nx = res;
      ny = Math.max(20, Math.round(res * aspect));
    } else {
      ny = res;
      nx = Math.max(20, Math.round(res / aspect));
    }
    const maxCells = 42000;
    if (nx * ny > maxCells) {
      const k = Math.sqrt(maxCells / (nx * ny));
      nx = Math.max(20, Math.floor(nx * k));
      ny = Math.max(20, Math.floor(ny * k));
    }
    const heightMm = widthMm * (imgH / imgW);
    const cols = nx + 1;
    const rows = ny + 1;
    const count = cols * rows;

    let field = new Float32Array(count);
    for (let j = 0; j <= ny; j++) {
      // j=0 is bottom (image v=1), j=ny is top (image v=0)
      const v = 1 - j / ny;
      for (let i = 0; i <= nx; i++) {
        const u = i / nx;
        const lum = sampleBilinear(gray, imgW, imgH, u, v);
        field[j * cols + i] = isLitho ? 1 - lum : lum;
      }
    }
    if (smooth) field = smoothField(field, nx, ny);

    const thick = new Float32Array(count);
    for (let j = 0; j <= ny; j++) {
      const yMm = (j / ny) * heightMm;
      const inYBorder =
        borderMm > 0 && (yMm <= borderMm || yMm >= heightMm - borderMm);
      for (let i = 0; i <= nx; i++) {
        const xMm = (i / nx) * widthMm;
        const inXBorder =
          borderMm > 0 && (xMm <= borderMm || xMm >= widthMm - borderMm);
        thick[j * cols + i] =
          inXBorder || inYBorder ? maxThick : baseMm + field[j * cols + i] * reliefMm;
      }
    }

    const totalV = count * 2;
    const totalF = (nx * ny * 2 + nx * 2 + ny * 2) * 2;
    vertices = new Float32Array(totalV * 3);
    faces = new Uint32Array(totalF * 3);

    const frontIdx = (i, j) => j * cols + i;
    const backIdx = (i, j) => count + j * cols + i;

    if (shape === "curved") {
      // Upright 110-degree cylindrical arc standing on Z = 0.
      const arcRad = (110 * Math.PI) / 180;
      const R = widthMm / arcRad;
      for (let j = 0; j <= ny; j++) {
        const z = (j / ny) * heightMm;
        for (let i = 0; i <= nx; i++) {
          const theta = (i / nx - 0.5) * arcRad;
          const sinT = Math.sin(theta),
            cosT = Math.cos(theta);
          const rf = R + thick[j * cols + i];
          const f3 = frontIdx(i, j) * 3;
          vertices[f3] = rf * sinT;
          vertices[f3 + 1] = -rf * cosT;
          vertices[f3 + 2] = z;
          const b3 = backIdx(i, j) * 3;
          vertices[b3] = R * sinT;
          vertices[b3 + 1] = -R * cosT;
          vertices[b3 + 2] = z;
        }
      }
    } else {
      // Flat plaque lying on Z = 0, facing +Z.
      for (let j = 0; j <= ny; j++) {
        const y = (j / ny - 0.5) * heightMm;
        for (let i = 0; i <= nx; i++) {
          const x = (i / nx - 0.5) * widthMm;
          const t = thick[j * cols + i];
          const f3 = frontIdx(i, j) * 3;
          vertices[f3] = x;
          vertices[f3 + 1] = y;
          vertices[f3 + 2] = t;
          const b3 = backIdx(i, j) * 3;
          vertices[b3] = x;
          vertices[b3 + 1] = y;
          vertices[b3 + 2] = 0;
        }
      }
    }

    let fp = 0;
    const tri = (a, b, c) => {
      faces[fp++] = a;
      faces[fp++] = b;
      faces[fp++] = c;
    };
    // Front (+Z for flat, outward radial for curved) and back faces
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const f00 = frontIdx(i, j),
          f10 = frontIdx(i + 1, j),
          f11 = frontIdx(i + 1, j + 1),
          f01 = frontIdx(i, j + 1);
        tri(f00, f10, f11);
        tri(f00, f11, f01);

        const b00 = backIdx(i, j),
          b10 = backIdx(i + 1, j),
          b11 = backIdx(i + 1, j + 1),
          b01 = backIdx(i, j + 1);
        tri(b00, b11, b10);
        tri(b00, b01, b11);
      }
    }
    // Bottom edge (j = 0)
    for (let i = 0; i < nx; i++) {
      const b0 = backIdx(i, 0),
        b1 = backIdx(i + 1, 0),
        f1 = frontIdx(i + 1, 0),
        f0 = frontIdx(i, 0);
      tri(b0, b1, f1);
      tri(b0, f1, f0);
    }
    // Top edge (j = ny)
    for (let i = 0; i < nx; i++) {
      const f0 = frontIdx(i, ny),
        f1 = frontIdx(i + 1, ny),
        b1 = backIdx(i + 1, ny),
        b0 = backIdx(i, ny);
      tri(f0, f1, b1);
      tri(f0, b1, b0);
    }
    // Left edge (i = 0)
    for (let j = 0; j < ny; j++) {
      const b0 = backIdx(0, j),
        f0 = frontIdx(0, j),
        f1 = frontIdx(0, j + 1),
        b1 = backIdx(0, j + 1);
      tri(b0, f0, f1);
      tri(b0, f1, b1);
    }
    // Right edge (i = nx)
    for (let j = 0; j < ny; j++) {
      const f0 = frontIdx(nx, j),
        b0 = backIdx(nx, j),
        b1 = backIdx(nx, j + 1),
        f1 = frontIdx(nx, j + 1);
      tri(f0, b0, b1);
      tri(f0, b1, f1);
    }
  }

  // Compute bounding box & center XY with bottom at Z = 0.
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i],
      y = vertices[i + 1],
      z = vertices[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  for (let i = 0; i < vertices.length; i += 3) {
    vertices[i] -= cx;
    vertices[i + 1] -= cy;
    vertices[i + 2] -= minZ;
  }
  const out = {
    ...part("Solid"),
    name: String(name || "Relief").slice(0, 80),
    color,
    x: 0,
    y: 0,
    z: 0,
    w: round3(maxX - minX),
    d: round3(maxY - minY),
    h: round3(maxZ - minZ),
    mesh64: packMesh(vertices, faces),
  };
  if (!valid({ version: 1, bed: "Prusa MK4S", parts: [out] })) {
    throw Error("Generated relief exceeds supported mesh or size limits.");
  }
  return out;
}
