// The shapes the grand piano is cut from. An outline is a closed list of [x, d]: x to the treble side, d away from the player (-z), going
// round against the clock seen from above.
import * as THREE from "three";

/** The outer sides of the case and where it ends, metres. */
export const LEFT = -0.68,
  RIGHT = 0.774,
  TAIL = 1.76;
/** Up to here the treble side runs straight back; then comes the long curve. */
export const STRAIGHT = 0.62;

const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The case seen from above, from `front` to the tail, `inset` metres inside its outer face. */
export function outline(inset = 0, front = 0.238) {
  const path = new THREE.Path();
  path.moveTo(RIGHT, STRAIGHT);
  path.bezierCurveTo(RIGHT, 0.8, 0.66, 0.9, 0.55, 0.985);
  path.bezierCurveTo(0.42, 1.085, 0.225, 1.26, 0.2, 1.45);
  path.bezierCurveTo(0.18, 1.6, 0.03, TAIL, -0.22, TAIL);
  path.bezierCurveTo(-0.45, TAIL, LEFT, 1.72, LEFT, 1.5);
  const round = path.getSpacedPoints(260).map((p) => [p.x, p.y]);
  return offset([[LEFT, front], [RIGHT, front], ...round], inset, [front]);
}

/** The outline moved `by` metres inwards. `cut`: the two points of the front edge stay at this d */
export function offset(points, by, [cut] = [], open) {
  if (!by) return points;
  const out = corners(points, open).map(({ miter }, i) => [points[i][0] - miter[0] * by, points[i][1] - miter[1] * by]);
  if (cut !== undefined) out[0][1] = out[1][1] = cut;
  return out;
}

/** At every point: the way out, long enough that a step along it moves both sides evenly, and the outward normals of the two sides. */
function corners(points, open) {
  const n = points.length,
    sides = points.map((a, i) => {
      const b = points[(i + 1) % n],
        l = far(a, b) || 1;
      return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    });
  // at an open end the wall goes on straight
  const gap = (i) => open?.(points[i]) && open(points[(i + 1) % n]);
  return points.map((_, i) => {
    const last = (i + n - 1) % n,
      before = sides[gap(last) ? i : last],
      after = sides[gap(i) ? last : i],
      sum = [before[0] + after[0], before[1] + after[1]],
      l = Math.hypot(...sum) || 1,
      mean = [sum[0] / l, sum[1] / l],
      cos = Math.max(0.3, mean[0] * after[0] + mean[1] * after[1]),
      // a turn of more than 35 degrees is an edge, a smaller one part of a curve
      edge = before[0] * after[0] + before[1] * after[1] < 0.82;
    return { miter: [mean[0] / cos, mean[1] / cos], before: edge ? before : mean, after: edge ? after : mean };
  });
}

/** Whether a point lies inside an outline. */
export function contains(points, [x, d]) {
  let inside = false;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    if (a[1] > d !== b[1] > d && x < a[0] + ((d - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  });
  return inside;
}

/** How far it is from `from` in the direction `way` to the last side of the outline in that direction. */
export function reach(points, from, way) {
  let most = 0;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length],
      e = [b[0] - a[0], b[1] - a[1]],
      cross = way[0] * e[1] - way[1] * e[0];
    if (Math.abs(cross) < 1e-9) return;
    const w = [a[0] - from[0], a[1] - from[1]],
      t = (w[0] * e[1] - w[1] * e[0]) / cross,
      u = (w[0] * way[1] - w[1] * way[0]) / cross;
    if (u >= 0 && u <= 1) most = Math.max(most, t);
  });
  return most;
}

/** The x of the treble side at `d`. */
export const trebleSide = (points, d) => reach(points, [-0.3, d], [1, 0]) - 0.3;

export function ellipse(x, d, a, b, count = 48) {
  // (a hole goes round the other way)
  return Array.from({ length: count }, (_, i) => [x + a * Math.cos((-2 * Math.PI * i) / count), d + b * Math.sin((-2 * Math.PI * i) / count)]);
}

export function roundedRect(x0, x1, d0, d1, r, steps = 6) {
  const out = [];
  for (const [x, d, from] of [[x1 - r, d0 + r, -0.5], [x1 - r, d1 - r, 0], [x0 + r, d1 - r, 0.5], [x0 + r, d0 + r, 1]]) // prettier-ignore
    for (let i = 0; i <= steps; i++) {
      const a = (from + i / steps / 2) * Math.PI;
      out.push([x + r * Math.cos(a), d + r * Math.sin(a)]);
    }
  return out;
}

/**
 * An outline made thick, from height `y0` to `y1`, its edges rounded by `round`. Curves are smooth: every point has the normal of the
 * curve, not of the short flat piece it is made of. Between two `open` points there is no wall: there
 * the piece runs into another. The walls of `holes` are a material group of their own.
 */
export function solid(points, y0, y1, { round = 0.004, holes = [], steps = 4, open } = {}) {
  const position = [],
    normal = [],
    uv = [];
  const put = ([x, d], y, [nx, nd], ny) => {
    position.push(x, y, -d);
    normal.push(nx, ny, -nd);
    uv.push(x, d);
  };
  // from the bottom edge round to the wall and round to the top: how far in, how high, how far the normal looks up
  const rings = [];
  for (let i = 0; i <= steps; i++) rings.push([1 - Math.sin((i / steps) * (Math.PI / 2)), -Math.cos((i / steps) * (Math.PI / 2))]);
  const profile = [
    ...rings.map(([inward, up]) => [inward * round, y0 + round + up * round, up]),
    ...rings.toReversed().map(([inward, up]) => [inward * round, y1 - round - up * round, -up]),
  ];
  const wall = (loop) => {
    const at = corners(loop, open);
    loop.forEach((a, i) => {
      const j = (i + 1) % loop.length,
        b = loop[j];
      if (open?.(a) && open(b)) return;
      for (let k = 0; k + 1 < profile.length; k++) {
        const corner = (p, c, n, [inward, y, up]) => {
          const flat = Math.sqrt(1 - up * up);
          put([p[0] - c.miter[0] * inward, p[1] - c.miter[1] * inward], y, [n[0] * flat, n[1] * flat], up);
        };
        const [low, high] = [profile[k], profile[k + 1]];
        corner(a, at[i], at[i].after, low);
        corner(b, at[j], at[j].before, low);
        corner(b, at[j], at[j].before, high);
        corner(a, at[i], at[i].after, low);
        corner(b, at[j], at[j].before, high);
        corner(a, at[i], at[i].after, high);
      }
    });
  };
  wall(points);
  const flat = [points, ...holes].map((loop) => offset(loop, round, [], open).map(([x, d]) => new THREE.Vector2(x, d))),
    all = flat.flat();
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) {
    const [p, q, r] = [a, b, c].map((i) => all[i].toArray()),
      turn = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0 ? [p, q, r] : [p, r, q];
    for (const v of turn) put(v, y1, [0, 0], 1);
    for (const v of turn.toReversed()) put(v, y0, [0, 0], -1);
  }
  const outer = position.length / 3;
  for (const hole of holes) wall(hole);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (holes.length) {
    g.addGroup(0, outer, 0);
    g.addGroup(outer, position.length / 3 - outer, 1);
  }
  return g;
}

/** Turns a `solid` whose outline was drawn in [d, y] on its side: its thickness runs along x. */
export const sideways = (g) => g.applyMatrix4(new THREE.Matrix4().set(0, 1, 0, 0, 0, 0, -1, 0, -1, 0, 0, 0, 0, 0, 0, 1));
