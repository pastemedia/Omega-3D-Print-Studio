import { part, mesh } from "./model.mjs";
import { measures } from "./stl.mjs";
import { viewportCache } from "./viewport.mjs";
const p = part("Vase"),
  cache = viewportCache();
function time(fn) {
  const times = [];
  for (let i = 0; i < 55; i++) {
    p.angle = i;
    const start = performance.now();
    fn();
    if (i >= 5) times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[25];
}
console.log(
  "Median ms for one vase pose and metrics, 50 updates after 5 warmups",
  {
    fresh: time(() => {
      const o = mesh(p);
      measures(o.geometry);
      o.geometry.dispose();
      o.material.dispose();
    }),
    cached: time(() => cache.metrics(cache.update([p])[0].geometry)),
  },
);
