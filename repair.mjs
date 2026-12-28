// Weld to a micron grid, drop repeated triangles and orient connected neighbours.
export function repair(input) {
  if (!input.length || input.length % 9 || input.length > 900000)
    throw Error("Expected up to 100,000 complete triangles.");
  const ids = new Map(),
    coords = [],
    faces = [],
    seen = new Set(),
    edges = new Map();
  let removed = 0,
    flipped = 0;
  function vertex(i) {
    const p = [input[i], input[i + 1], input[i + 2]];
    if (!p.every(Number.isFinite))
      throw Error("Mesh contains invalid coordinates.");
    const key = p.map((x) => Math.round(x * 1000)).join(",");
    if (!ids.has(key)) {
      ids.set(key, coords.length);
      coords.push(p);
    }
    return ids.get(key);
  }
  for (let i = 0; i < input.length; i += 9) {
    const f = [vertex(i), vertex(i + 3), vertex(i + 6)];
    const key = f
      .slice()
      .sort((a, b) => a - b)
      .join(",");
    if (new Set(f).size !== 3 || seen.has(key)) {
      removed++;
      continue;
    }
    seen.add(key);
    for (let j = 0; j < 3; j++) {
      const a = f[j],
        b = f[(j + 1) % 3],
        k = a < b ? a + ":" + b : b + ":" + a;
      if (!edges.has(k)) edges.set(k, []);
      edges.get(k).push([faces.length, a < b]);
    }
    faces.push(f);
  }
  const links = faces.map(() => []);
  for (const pair of edges.values()) {
    if (pair.length !== 2)
      throw Error(
        "A closed mesh is required. Repair open or non-manifold edges before importing.",
      );
    const [[a, x], [b, y]] = pair;
    links[a].push([b, x === y]);
    links[b].push([a, x === y]);
  }
  const reverse = [];
  for (let i = 0; i < faces.length; i++) {
    if (reverse[i] !== undefined) continue;
    reverse[i] = false;
    const queue = [i];
    for (let j = 0; j < queue.length; j++) {
      const a = queue[j];
      for (const [b, same] of links[a]) {
        const value = reverse[a] !== same;
        if (reverse[b] === undefined) {
          reverse[b] = value;
          queue.push(b);
        } else if (reverse[b] !== value)
          throw Error("Mesh has conflicting surface orientations.");
      }
    }
    if (queue.filter((a) => reverse[a]).length > queue.length / 2)
      for (const a of queue) reverse[a] = !reverse[a];
  }
  const out = new Float32Array(faces.length * 9);
  let volume = 0;
  faces.forEach((f, i) => {
    if (reverse[i]) {
      f.reverse();
      flipped++;
    }
    const [a, b, c] = f.map((id) => coords[id]);
    out.set(a, i * 9);
    out.set(b, i * 9 + 3);
    out.set(c, i * 9 + 6);
    volume +=
      a[0] * (b[1] * c[2] - b[2] * c[1]) +
      a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0]);
  });
  if (volume < 0) {
    flipped = faces.length - flipped;
    for (let i = 0; i < out.length; i += 9)
      for (let j = i; j < i + 3; j++)
        [out[j], out[j + 3]] = [out[j + 3], out[j]];
  }
  return { points: out, removed, flipped };
}
