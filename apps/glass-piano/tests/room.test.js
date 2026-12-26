/** The grand piano holds together: its lid lies on its stick, and the stick stands on the rim. */
import { describe, expect, it } from "vitest";
import { stick } from "../src/room.js";
import { contains, offset, outline, reach, solid } from "../src/shape.js";

describe("grand piano", () => {
  const rim = outline(0, 0.238);

  it("stands its stick on the rim and holds the lid near its edge", () => {
    const { foot, head, along } = stick(),
      side = reach(rim, [0, foot[2]], [1, 0]);
    expect(contains(rim, [foot[0], foot[2]])).toBe(true);
    // the rim is 45 mm wide
    expect(contains(offset(rim, 0.045), [foot[0], foot[2]])).toBe(false);
    // under the lid, 3 to 6 cm inside its edge
    const inside = side + 0.68 - along;
    expect(inside).toBeGreaterThan(0.03);
    expect(inside).toBeLessThan(0.06);
    expect(head[1] - foot[1]).toBeGreaterThan(0.5);
  });

  it("is cut from outlines that do not cross themselves", () => {
    for (const [inset, front] of [
      [0, 0.238],
      [0, 0.47],
      [0.045, 0.43],
      [0.06, 0.435],
      [0.078, 0.435],
    ]) {
      // prettier-ignore
      const loop = outline(inset, front);
      for (let i = 0; i < loop.length; i++)
        for (let j = i + 2; j < loop.length; j++) {
          if (i === 0 && j === loop.length - 1) continue;
          const [a, b, c, d] = [loop[i], loop[i + 1], loop[j], loop[(j + 1) % loop.length]],
            side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
          expect(side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0).toBe(false);
        }
    }
  });

  it("has faces that look the way their normals do", () => {
    const { position: p, normal: n } = solid(rim, 0, 0.3, { round: 0.008, holes: [outline(0.045, 0.43).toReversed()] }).attributes;
    let wrong = 0;
    for (let i = 0; i < p.count; i += 3) {
      const at = (k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)],
        [a, b, c] = [0, 1, 2].map(at),
        u = b.map((v, k) => v - a[k]),
        w = c.map((v, k) => v - a[k]),
        face = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      if (face[0] * n.getX(i) + face[1] * n.getY(i) + face[2] * n.getZ(i) < -1e-12) wrong++;
    }
    expect(wrong).toBe(0);
  });
});
