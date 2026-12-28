// Indexed binary STL path. Preserve exact float32 coordinates and use a
// bounded open-address table instead of per-corner strings and JS objects.
export const maxFacets = 2_000_000;
export const maxBinary = 84 + 50 * maxFacets;
const cache = new WeakMap();
function encode(a) {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  if (globalThis.Buffer)
    return Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    ).toString("base64");
  if (bytes.toBase64) return bytes.toBase64();
  let out = "";
  for (let i = 0; i < bytes.length; i += 24576)
    out += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
  return out;
}
function decode(text, Type, max) {
  if (
    typeof text !== "string" ||
    text.length > (max * 16) / 3 + 4 ||
    text.length % 4
  )
    throw Error("Invalid packed mesh");
  const bytes = globalThis.Buffer
    ? Buffer.from(text, "base64")
    : Uint8Array.fromBase64
      ? Uint8Array.fromBase64(text)
      : Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  if (bytes.length % 12 || bytes.length < 48 || bytes.length > max * 4)
    throw Error("Invalid packed buffer");
  return new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}
function inspect(v, f) {
  const n = v.length / 3;
  const min = [Infinity, Infinity, Infinity],
    max = min.map(() => -Infinity);
  for (let i = 0; i < v.length; i++) {
    const a = i % 3,
      x = v[i];
    if (!Number.isFinite(x)) throw Error("Non-finite mesh coordinate");
    if (x < min[a]) min[a] = x;
    if (x > max[a]) max[a] = x;
  }
  const size = max.map((x, i) => x - min[i]);
  if (size.some((x) => x < 1 || x > 1000))
    throw Error("Dimensions must be 1–1000 mm.");
  // Encode the unordered pair and direction in one exact integer. Every
  // manifold edge must occur precisely twice with opposite directions.
  const edges = new Float64Array(f.length);
  let volume = 0;
  for (let i = 0; i < f.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = f[i + j],
        b = f[i + ((j + 1) % 3)];
      if (a >= n || a === b) throw Error("Invalid triangle indices");
      edges[i + j] = a < b ? 2 * (a * n + b) : 2 * (b * n + a) + 1;
    }
    const a = f[i] * 3,
      b = f[i + 1] * 3,
      c = f[i + 2] * 3;
    const ux = v[b] - v[a],
      uy = v[b + 1] - v[a + 1],
      uz = v[b + 2] - v[a + 2];
    const vx = v[c] - v[a],
      vy = v[c + 1] - v[a + 1],
      vz = v[c + 2] - v[a + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    if (!x && !y && !z) throw Error("Degenerate triangle in dense mesh");
    volume +=
      (v[a] - min[0]) * x + (v[a + 1] - min[1]) * y + (v[a + 2] - min[2]) * z;
  }
  edges.sort();
  for (let i = 0; i < edges.length; i += 2)
    if (edges[i] % 2 || edges[i + 1] !== edges[i] + 1)
      throw Error("Dense STL requires closed, consistently oriented edges.");
  if (Math.abs(volume) < 1e-7) throw Error("Mesh has no enclosed volume");
  return { size, volume };
}
export function unpack(blob) {
  if (cache.has(blob)) return cache.get(blob);
  const vertices = decode(blob.xyz, Float32Array, maxFacets * 3);
  const faces = decode(blob.tri, Uint32Array, maxFacets * 3);
  const info = inspect(vertices, faces);
  if (info.volume < 0) throw Error("Reversed dense mesh");
  const result = { vertices, faces, ...info };
  cache.set(blob, result);
  return result;
}
export function denseSTL(buffer) {
  const data = new DataView(buffer);
  const count = data.byteLength >= 84 ? data.getUint32(80, true) : 0;
  if (count < 4 || count > maxFacets || 84 + 50 * count !== data.byteLength)
    throw Error("Expected binary STL up to 2 million complete triangles.");
  const table = new Uint32Array(2 ** Math.ceil(Math.log2(2 * count)));
  const mask = table.length - 1;
  const v = new Float32Array(count * 3),
    bits = new Uint32Array(v.buffer);
  const f = new Uint32Array(count * 3);
  let used = 0;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 3; j++) {
      const pos = 96 + i * 50 + j * 12;
      const x = data.getUint32(pos, true) & 0xffffffff,
        y = data.getUint32(pos + 4, true) & 0xffffffff,
        z = data.getUint32(pos + 8, true) & 0xffffffff;
      const a = x === -2147483648 ? 0 : x >>> 0,
        b = y === -2147483648 ? 0 : y >>> 0,
        c = z === -2147483648 ? 0 : z >>> 0;
      const h =
        Math.imul(a, 73856093) ^
        Math.imul(b, 19349663) ^
        Math.imul(c, 83492791);
      const mixed = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
      let slot = (mixed ^ (mixed >>> 13)) & mask;
      let probes = 0;
      while (table[slot]) {
        const k = (table[slot] - 1) * 3;
        if (bits[k] === a && bits[k + 1] === b && bits[k + 2] === c) break;
        if (++probes > 16384)
          throw Error("Mesh indexing exceeded probe budget");
        slot = (slot + 1) & mask;
      }
      if (!table[slot]) {
        if (used >= count)
          throw Error("Too many unshared vertices for a closed mesh");
        bits[used * 3] = a;
        bits[used * 3 + 1] = b;
        bits[used * 3 + 2] = c;
        table[slot] = ++used;
      }
      f[i * 3 + j] = table[slot] - 1;
    }
  }
  const vertices = v.slice(0, used * 3);
  const { size, volume } = inspect(vertices, f);
  if (volume < 0)
    for (let i = 0; i < f.length; i += 3) {
      const t = f[i];
      f[i] = f[i + 1];
      f[i + 1] = t;
    }
  const packed = { xyz: encode(vertices), tri: encode(f) };
  cache.set(packed, { vertices, faces: f, size, volume: Math.abs(volume) });
  return {
    packed,
    w: size[0],
    d: size[1],
    h: size[2],
    removed: 0,
    flipped: volume < 0 ? count : 0,
  };
}
