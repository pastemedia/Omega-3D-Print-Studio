import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { components, decodeMask, islandScan } from "./islands.mjs";

// Decoder fixtures start after archive validation. No CRCs needed here.
function fixture(raw) {
  const compressed = deflateSync(Buffer.from(raw));
  const chunks = [Buffer.alloc(33)];
  chunks[0].writeUInt32BE(13, 8);
  chunks[0].write("IHDR", 12);
  for (const bytes of [compressed.subarray(0, 5), compressed.subarray(5)]) {
    const c = Buffer.alloc(12 + bytes.length);
    c.writeUInt32BE(bytes.length);
    c.write("IDAT", 4);
    bytes.copy(c, 8);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
test("all five grayscale PNG filters and split IDAT", () => {
  // Every row must reconstruct to [10,20,30,40].
  const mask = decodeMask(
    fixture([
      0, 10, 20, 30, 40, 1, 10, 10, 10, 10, 2, 0, 0, 0, 0, 3, 5, 5, 5, 5, 4, 0,
      0, 0, 0,
    ]),
    4,
    5,
  );
  assert.deepEqual([...mask], Array(5).fill([10, 20, 30, 40]).flat());
  assert.throws(() => decodeMask(fixture([5, 1]), 1, 1), /filter/);
  assert.throws(() => decodeMask(fixture([0]), 1, 1), /length/);
  assert.throws(() => decodeMask(fixture([0, 1, 1]), 1, 1));
  const png = fixture([0, 1]);
  png[28] = 1;
  assert.throws(() => decodeMask(png, 1, 1), /encoding/);
});
test("diagonal contact is separate, a bridge connects runs, contact propagates", () => {
  const below = [255, 0, 0, 0, 0, 0];
  assert.equal(components([128, 127, 128, 0, 255, 0], below, 3, 2).length, 3);
  assert.deepEqual(components([128, 127, 128, 255, 255, 255], below, 3, 2), [
    { x: 0, y: 0, contact: true, pixels: 5 },
  ]);
});
test("run labels match an independent pixel flood fill on 200 seeded layer pairs", () => {
  let seed = 12345;
  const pixel = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  for (let n = 0; n < 200; n++) {
    const w = 1 + (n % 25),
      h = 1 + (n % 17);
    const current = Array.from({ length: w * h }, pixel),
      prior = Array.from(current, pixel);
    const seen = new Set(),
      expected = [];
    for (let i = 0; i < current.length; i++) {
      if (current[i] < 128 || seen.has(i)) continue;
      const stack = [i];
      let contact = false,
        pixels = 0;
      while (stack.length) {
        const j = stack.pop();
        if (!(current[j] >= 128) || seen.has(j)) continue;
        seen.add(j);
        pixels++;
        contact ||= prior[j] >= 128;
        stack.push(j + w, j - w);
        if (j % w) stack.push(j - 1);
        if (j % w < w - 1) stack.push(j + 1);
      }
      expected.push({ x: i % w, y: Math.floor(i / w), pixels, contact });
    }
    assert.deepEqual(components(current, prior, w, h), expected);
  }
});
test("blank layers, repeated masks, first-layer exemption and bed coordinates", () => {
  const scan = islandScan({ pixels: 4, width: 128 }, 0.05);
  const data = Buffer.alloc(5 * 2560),
    blank = fixture(data);
  data[5 * 1279 + 3] = 255;
  const filled = fixture(data);
  for (const png of [filled, filled, blank, blank, filled, filled])
    scan.add(png);
  const { rows, count, blank: empty, affected } = scan.result;
  assert.equal(empty, 2);
  assert.equal(count, 1);
  assert.equal(affected, 1);
  assert.equal(rows[0].layer, 5);
  assert.equal(rows[0].x, 0.025);
  assert.equal(rows[0].y, 0.025);
  assert.equal(rows[0].z, 0.25);
});

function stripe(first, last, left, right, brightness = 255) {
  const raw = Buffer.alloc(9 * 2560);
  for (let y = first; y <= last; y++)
    raw.fill(brightness, 9 * y + 1 + left, 9 * y + 2 + right);
  return fixture(raw);
}
const testScreen = { pixels: 8, width: 128 };
test("portrait mask measures X along rows and Y along columns with inclusive pixel edges", () => {
  const scan = islandScan(testScreen, 0.05);
  scan.add(stripe(100, 109, 1, 4, 128));
  assert.deepEqual(scan.result.maskSizeMm, [0.5, 0.2]);
  scan.add(stripe(0, 2559, 0, 7, 127));
  assert.deepEqual(scan.result.maskSizeMm, [0.5, 0.2]);
  assert.equal(scan.result.blank, 1);
});
test("support base contributes to contact but not measured model span", () => {
  const scan = islandScan(testScreen, 0.1, 7);
  const pad = stripe(0, 2559, 0, 7);
  for (let i = 0; i < 70; i++) scan.add(pad);
  assert.equal(scan.result.maskSizeMm, null);
  scan.add(stripe(100, 101, 1, 2));
  scan.add(stripe(101, 104, 2, 4));
  assert.deepEqual(scan.result.maskSizeMm, [0.25, 0.2]);
  assert.equal(scan.result.count, 0);
});
test("cached repeated mask crossing support elevation is still measured", () => {
  const scan = islandScan(testScreen, 0.025, 7);
  const same = stripe(0, 2559, 0, 7);
  for (let i = 0; i < 280; i++) scan.add(same);
  assert.equal(scan.result.maskSizeMm, null);
  scan.add(same);
  assert.deepEqual(scan.result.maskSizeMm, [128, 0.4]);
});
test("blank masks never manufacture an exposed size", () => {
  const scan = islandScan(testScreen, 0.05);
  const blank = stripe(0, 1, 0, 1, 0);
  scan.add(blank);
  scan.add(blank);
  assert.equal(scan.result.maskSizeMm, null);
});
