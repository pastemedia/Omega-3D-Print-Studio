import { meshRoundSession } from "./mesh-round.mjs";
export function bracketFixture(k, tip = 10) {
  const solid = k.Manifold.extrude(
    [
      [
        [0, 0],
        [30, 0],
        [30, 10],
        [10, 10],
        [tip, 30],
        [0, 30],
      ],
    ],
    20,
  );
  const data = solid.getMesh();
  const points = new Float32Array(data.triVerts.length * 3);
  data.triVerts.forEach((id, i) =>
    points.set(data.vertProperties.subarray(3 * id, 3 * id + 3), 3 * i),
  );
  solid.delete();
  return meshRoundSession(k, points);
}
