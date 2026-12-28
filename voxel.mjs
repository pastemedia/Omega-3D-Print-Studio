// Sample signed distances to the closest axis crossing. Three directions
// vote on inside/outside so a ray grazing an edge cannot fill a cavity.
export function remesh(kernel, source, step) {
  if (!Number.isFinite(step) || step < 0.2 || step > 20)
    throw Error("Voxel spacing must be 0.2–20 mm.");
  const box = source.boundingBox();
  const size = box.max.map((x, i) => x - box.min[i]);
  if (Math.min(...size) < step * 2)
    throw Error("Use at least two voxels across the smallest dimension.");
  const dims = size.map((x) => Math.ceil(x / step) + 6);
  const count = dims.reduce((a, b) => a * b);
  if (count > 1200000)
    throw Error("Grid exceeds 1.2 million samples. Increase voxel spacing.");
  const stride = [1, dims[0], dims[0] * dims[1]];
  const min = size.map((x, i) => box.min[i] + (x - (dims[i] - 1) * step) / 2);
  const max = min.map((x, i) => x + (dims[i] - 1) * step);
  const field = new Float32Array(count).fill(2 * step);
  const votes = new Uint8Array(count);
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3,
      v = (axis + 2) % 3;
    for (let i = 0; i < dims[u]; i++)
      for (let j = 0; j < dims[v]; j++) {
        const origin = min.slice();
        origin[u] += step * i;
        origin[v] += step * j;
        const end = origin.slice();
        end[axis] = max[axis];
        const hits = source.rayCast(origin, end);
        if (!hits.length) continue;
        let cursor = 0,
          inside = 0;
        for (let k = 0; k < dims[axis]; k++) {
          const index = i * stride[u] + j * stride[v] + k * stride[axis];
          const coord = min[axis] + step * k;
          while (cursor < hits.length && hits[cursor].position[axis] < coord)
            inside += hits[cursor++].crossing;
          if (inside > 0) votes[index]++;
          if (cursor)
            field[index] = Math.min(
              field[index],
              coord - hits[cursor - 1].position[axis],
            );
          if (cursor < hits.length)
            field[index] = Math.min(
              field[index],
              hits[cursor].position[axis] - coord,
            );
        }
      }
  }
  for (let i = 0; i < count; i++) if (votes[i] < 2) field[i] *= -1;
  const [nx, ny] = dims;
  const slab = nx * ny;
  function sample(p) {
    const x = (p[0] - min[0]) / step,
      y = (p[1] - min[1]) / step,
      z = (p[2] - min[2]) / step;
    const a = Math.floor(x),
      b = Math.floor(y),
      c = Math.floor(z);
    if (
      a < 0 ||
      b < 0 ||
      c < 0 ||
      a >= nx - 1 ||
      b >= ny - 1 ||
      c >= dims[2] - 1
    )
      return -step;
    const t = x - a,
      s = y - b,
      r = z - c;
    const row = (i) => field[i] * (1 - t) + field[i + 1] * t;
    const plane = (i) => row(i) * (1 - s) + row(i + nx) * s;
    const offset = a + b * nx + c * slab;
    return plane(offset) * (1 - r) + plane(offset + slab) * r;
  }
  return kernel.Manifold.levelSet(sample, { min, max }, step, 0, step * 0.01);
}
