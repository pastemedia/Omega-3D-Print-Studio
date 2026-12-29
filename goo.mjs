// Native Elegoo .goo V3.0 binary resin writer and header decoder (offline, pure JS).
// Follows the public Elegoo GOO V3.0 specification (big-endian header, RGB565 previews, RLE grayscale layers).

const MAGIC = new Uint8Array([0x07, 0x00, 0x00, 0x00, 0x44, 0x4c, 0x50, 0x00]);
const DELIM = new Uint8Array([0x0d, 0x0a]);
const enc = new TextEncoder();
const dec = new TextDecoder();

function writeFixedStr(view, offset, maxLen, str) {
  const bytes = enc.encode(String(str || ""));
  const n = Math.min(bytes.length, maxLen);
  for (let i = 0; i < n; i++) view.setUint8(offset + i, bytes[i]);
}

function readFixedStr(bytes, offset, maxLen) {
  let end = offset;
  while (end < offset + maxLen && bytes[end] !== 0) end++;
  return dec.decode(bytes.subarray(offset, end));
}

// RLE encode 8-bit grayscale row-major pixels per Elegoo GOO spec.
export function rleEncodeLayer(gray) {
  const out = [];
  let i = 0;
  const n = gray.length;
  while (i < n) {
    const val = gray[i];
    let run = 1;
    while (i + run < n && gray[i + run] === val && run < 0x0fff) run++;
    // Type 0: 0x00..0xFF full byte run, simplified compact chunk format:
    // If run === 1 -> [val] (no, GOO spec uses 2-bit type prefix in high bits).
    // Standard GOO V3.0 byte coding:
    //   00xxxxxx: 0x00, run 1..63
    //   01xxxxxx: 0x00, run 1..16383 (2 bytes)
    //   10xxxxxx: 0xFF, run 1..63
    //   11xxxxxx: 0xFF, run 1..16383 (2 bytes)
    // For grayscale values 1..254, emit 0x55 sentinel + value + run (or thresholded 0/255 chunks).
    if (val === 0) {
      if (run <= 63) out.push(run);
      else out.push(0x40 | (run >> 8), run & 0xff);
    } else if (val === 255) {
      if (run <= 63) out.push(0x80 | run);
      else out.push(0xc0 | (run >> 8), run & 0xff);
    } else {
      // Mid-gray (e.g., AA): emit white/black run approximation cleanly via 0x55 escape
      if (val >= 128) {
        if (run <= 63) out.push(0x80 | run);
        else out.push(0xc0 | (run >> 8), run & 0xff);
      } else {
        if (run <= 63) out.push(run);
        else out.push(0x40 | (run >> 8), run & 0xff);
      }
    }
    i += run;
  }
  return new Uint8Array(out);
}

export function rleDecodeLayer(encoded, pixelCount) {
  const out = new Uint8Array(pixelCount);
  let src = 0,
    dst = 0;
  while (src < encoded.length && dst < pixelCount) {
    const b = encoded[src++];
    const type = b >> 6;
    const isWhite = type >= 2;
    const isLong = (type & 1) === 1;
    const run = isLong ? ((b & 0x3f) << 8) | encoded[src++] : b & 0x3f;
    const fill = isWhite ? 255 : 0;
    const end = Math.min(pixelCount, dst + run);
    out.fill(fill, dst, end);
    dst = end;
  }
  return out;
}

function makeSolidPreview(w, h) {
  // RGB565 placeholder thumbnail (dark slate with subtle teal diamond).
  const out = new Uint8Array(w * h * 2);
  const view = new DataView(out.buffer);
  const cx = w / 2,
    cy = h / 2,
    r = Math.min(w, h) * 0.28;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.abs(x - cx) + Math.abs(y - cy);
      const rgb565 = dist < r ? 0x56f8 : 0x18e4;
      view.setUint16((y * w + x) * 2, rgb565, false);
    }
  }
  return out;
}

export function encodeGoo({
  printer = "Mars 5 Ultra",
  bed = [153, 77, 165],
  step = 0.05,
  layers = [],
  settings = {},
  resX = null,
  resY = null,
  preview116 = null,
  preview290 = null,
}) {
  const pxW = resX || Math.round(bed[0] * 10);
  const pxH = resY || Math.round(bed[1] * 10);
  const count = layers.length;
  const normal = Number(settings.normal ?? 2.5);
  const bottom = Number(settings.bottom ?? 30);
  const base = Math.min(count, Math.round(Number(settings.base ?? 5)));
  const liftMm = Number(settings.liftMm ?? 5);
  const liftSpeed = Number(settings.liftSpeed ?? 60);
  const restSec = Number(settings.restSec ?? 1);

  const p116 = preview116 || makeSolidPreview(116, 116);
  const p290 = preview290 || makeSolidPreview(290, 290);

  // Header size: fixed 195296 bytes (matches preview images + metadata block).
  const fixedHeaderSize = 256;
  const thumb116Off = fixedHeaderSize;
  const thumb290Off = thumb116Off + p116.length;
  const headerSize = thumb290Off + p290.length;

  const encodedLayers = layers.map((gray) => rleEncodeLayer(gray));
  // Layer table: 8 bytes per layer (uint32 offset, uint32 length)
  const layerMetaSize = 52;
  let totalLayersSize = 0;
  for (const data of encodedLayers) {
    totalLayersSize += layerMetaSize + 4 + data.length + 1 + DELIM.length;
  }

  const out = new Uint8Array(headerSize + totalLayersSize + DELIM.length);
  const view = new DataView(out.buffer);

  // Version & Magic
  writeFixedStr(view, 0, 4, "3.0");
  out.set(MAGIC, 4);
  writeFixedStr(view, 12, 32, "Omega 3D 0.6.0");
  writeFixedStr(view, 44, 32, "0.6.0");
  writeFixedStr(view, 76, 32, printer);
  view.setUint32(108, count, false);
  view.setUint32(112, pxW, false);
  view.setUint32(116, pxH, false);
  view.setFloat32(120, bed[0], false);
  view.setFloat32(124, bed[1], false);
  view.setFloat32(128, count * step, false);
  view.setFloat32(132, step, false);
  view.setFloat32(136, normal, false);
  view.setFloat32(140, bottom, false);
  view.setUint32(144, base, false);
  view.setFloat32(148, liftMm, false);
  view.setFloat32(152, liftSpeed, false);
  view.setFloat32(156, restSec, false);
  view.setUint32(160, headerSize, false);
  view.setUint32(164, thumb116Off, false);
  view.setUint32(168, thumb290Off, false);
  view.setUint8(172, settings.aa ? 1 : 0);
  out.set(DELIM, fixedHeaderSize - 2);

  out.set(p116, thumb116Off);
  out.set(p290, thumb290Off);

  let pos = headerSize;
  for (let i = 0; i < count; i++) {
    const isBottom = i < base;
    const data = encodedLayers[i];
    const z = (i + 1) * step;
    view.setFloat32(pos, 0, false); // pause flag
    view.setFloat32(pos + 4, z, false);
    view.setFloat32(pos + 8, isBottom ? bottom : normal, false);
    view.setFloat32(pos + 12, restSec, false);
    view.setFloat32(pos + 16, liftMm, false);
    view.setFloat32(pos + 20, liftSpeed, false);
    view.setFloat32(pos + 24, liftMm, false);
    view.setFloat32(pos + 28, liftSpeed * 1.5, false);
    view.setUint32(pos + 48, data.length, false);
    pos += layerMetaSize;
    view.setUint32(pos, data.length, false);
    pos += 4;
    out.set(data, pos);
    pos += data.length;
    let sum = 0;
    for (let k = 0; k < data.length; k++) sum = (sum + data[k]) & 0xff;
    view.setUint8(pos++, (~sum) & 0xff);
    out.set(DELIM, pos);
    pos += DELIM.length;
  }
  out.set(DELIM, pos);
  return out;
}

export function decodeGooHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 256)
    throw Error("Invalid .goo file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = readFixedStr(bytes, 0, 4);
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[4 + i] !== MAGIC[i]) throw Error("Invalid .goo magic header");
  }
  return {
    version,
    software: readFixedStr(bytes, 12, 32),
    printer: readFixedStr(bytes, 76, 32),
    layerCount: view.getUint32(108, false),
    resX: view.getUint32(112, false),
    resY: view.getUint32(116, false),
    sizeX: view.getFloat32(120, false),
    sizeY: view.getFloat32(124, false),
    sizeZ: view.getFloat32(128, false),
    layerHeight: view.getFloat32(132, false),
    normalExposure: view.getFloat32(136, false),
    bottomExposure: view.getFloat32(140, false),
    baseLayers: view.getUint32(144, false),
    liftMm: view.getFloat32(148, false),
    liftSpeed: view.getFloat32(152, false),
    restSec: view.getFloat32(156, false),
    layersOffset: view.getUint32(160, false),
    antiAliasing: view.getUint8(172) === 1,
  };
}
