import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { LOOKS } from "../src/glass";
import { FINGERS, Human, type FaceShape, type Side } from "../src/human";
import { Quality } from "../src/quality";

const load = (name: string) =>
  new Human(new Uint8Array(readFileSync(new URL(`../assets/${name}.bin`, import.meta.url))).buffer, { url: "", look: LOOKS.ice });
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const SIDES = ["L", "R"] as const satisfies readonly Side[];
const posed = (mesh: THREE.SkinnedMesh, i: number) => mesh.getVertexPosition(i, V()).applyMatrix4(mesh.matrixWorld);

/** One arm out from the side by `degrees`. */
function raise(h: Human, side: Side, degrees: number): void {
  const g = side === "R" ? -1 : 1, a = (degrees * Math.PI) / 180, from = h.at(`upperarm01.${side}`); // prettier-ignore
  const length = h.rest[`upperarm01.${side}`]!.distanceTo(h.rest[`lowerarm01.${side}`]!) + h.rest[`lowerarm01.${side}`]!.distanceTo(h.rest[`wrist.${side}`]!); // prettier-ignore
  const wrist = from.clone().add(V(g * Math.sin(a), -Math.cos(a), 0.03).multiplyScalar(length * 0.99));
  h.arm(side, wrist, from.clone().add(V(g * 0.1, -0.2, -1)));
}

/** The points of the open edges of a surface, one list for each opening. */
function openings(mesh: THREE.SkinnedMesh): THREE.Vector3[][] {
  const index = mesh.geometry.index!.array, used = new Map<string, [number, number, number]>(); // prettier-ignore
  for (let t = 0; t < index.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = index[t + k]!, b = index[t + ((k + 1) % 3)]!, key = a < b ? `${a},${b}` : `${b},${a}`; // prettier-ignore
      used.set(key, [a, b, (used.get(key)?.[2] ?? 0) + 1]);
    }
  const root = new Map<number, number>();
  const find = (v: number): number => {
    const p = root.get(v) ?? v;
    if (p === v) return v;
    const top = find(p);
    root.set(v, top);
    return top;
  };
  const rim = [...used.values()].filter((e) => e[2] === 1);
  for (const [a, b] of rim) root.set(find(a), find(b));
  const loops = new Map<number, Set<number>>();
  for (const [a, b] of rim) loops.set(find(a), (loops.get(find(a)) ?? new Set()).add(a).add(b));
  return [...loops.values()].map((loop) => Array.from(loop, (v) => V().fromBufferAttribute(mesh.geometry.attributes.position!, v)));
}

describe.each(["man", "woman", "man-stage", "woman-stage"])("%s: cloth and skin", (name) => {
  const h = load(name);

  it("leaves a shirt with its neck, its arms and its hem open and nothing else torn", () => {
    expect(openings(h.meshes.shirt!)).toHaveLength(4);
  });
  const top = (loop: THREE.Vector3[]) => Math.max(...loop.map((p) => p.y));
  const [neck] = openings(h.meshes.shirt!).sort((a, b) => top(b) - top(a)) as [THREE.Vector3[]];
  it.skipIf(name === "woman-stage")("has skin under the collar for an app that cuts it deeper: Glass Trumpet lays the new edge on it", () => {
    // the near edge of the skin, where it ends under the shirt
    const ends = openings(h.meshes.skin!).flat().filter((p) => p.y > 1.2 && p.y < top(neck)); // prettier-ignore
    const least = Math.min(...neck.flatMap((p) => ends.map((q) => q.distanceTo(p))));
    expect(least).toBeGreaterThan(0.045);
  });
  it("cuts the neckline in one even line, without bites or corners", () => {
    const box = new THREE.Box3().setFromPoints(neck), middle = box.getCenter(V()); // prettier-ignore
    const around = neck.map((p) => ({ p, angle: Math.atan2(p.x, p.z - middle.z) }));
    let off = 0;
    for (const { p, angle } of around) {
      // the line through its neighbours on both sides, 15 degrees each way
      const near = around.map((o) => ({ y: o.p.y, by: Math.atan2(Math.sin(o.angle - angle), Math.cos(o.angle - angle)) })).filter((o) => Math.abs(o.by) < 0.26); // prettier-ignore
      const mean = near.reduce((sum, o) => sum + o.y, 0) / near.length, turn = near.reduce((sum, o) => sum + o.by, 0) / near.length; // prettier-ignore
      const slope = near.reduce((sum, o) => sum + (o.by - turn) * (o.y - mean), 0) / near.reduce((sum, o) => sum + (o.by - turn) ** 2, 0);
      off = Math.max(off, Math.abs(p.y - mean + slope * turn));
    }
    expect(off).toBeLessThan(0.003); // the first collars, bitten at the nape and the sides: 17 mm hers, 3.1 mm his
  });
  it("gives skin and cloth weights that add up, in all eight and in the strongest four", () => {
    for (const part of ["skin", "shirt"]) {
      const a = h.meshes[part]!.geometry.attributes;
      for (let i = 0; i < a.position!.count; i += 3) {
        let eight = 0, four = 0; // prettier-ignore
        for (let k = 0; k < 4; k++) {
          eight += a.kitWeightA!.getComponent(i, k) + a.kitWeightB!.getComponent(i, k);
          four += a.skinWeight!.getComponent(i, k);
        }
        expect(eight).toBeCloseTo(1, 5);
        expect(four).toBeCloseTo(1, 5);
      }
    }
  });
  it("keeps the shirt whole when an arm is raised: no edge is pulled far apart", () => {
    const shirt = h.meshes.shirt!, index = shirt.geometry.index!.array; // prettier-ignore
    h.reset().finish();
    const rest = Array.from({ length: shirt.geometry.attributes.position!.count }, (_, i) => posed(shirt, i));
    for (const degrees of [45, 90, 130]) {
      h.reset();
      raise(h, "R", degrees);
      h.finish();
      const now = rest.map((_, i) => posed(shirt, i));
      let worst = 0;
      for (let t = 0; t < index.length; t += 3)
        for (let k = 0; k < 3; k++) {
          const a = index[t + k]!, b = index[t + ((k + 1) % 3)]!; // prettier-ignore
          worst = Math.max(worst, now[a]!.distanceTo(now[b]!) - rest[a]!.distanceTo(rest[b]!));
        }
      expect(worst, `${degrees} degrees`).toBeLessThan(0.014); // four bones a point pull 17 to 27 mm apart
    }
  });
});

describe.each(["man", "woman"])("%s: face", (name) => {
  const h = load(name), skin = h.meshes.skin!; // prettier-ignore
  const index = skin.geometry.index!.array, rest = skin.geometry.attributes.position!; // prettier-ignore
  const near: number[] = [];
  for (let t = 0; t < index.length; t += 3)
    if (V().fromBufferAttribute(rest, index[t]!).distanceTo(h.mouth.center) < 0.07) near.push(index[t]!, index[t + 1]!, index[t + 2]!);
  const shape = (shapes: Partial<Record<FaceShape, number>>) => {
    h.reset().face({ closed: 0, puff: 0, corners: 0, buzz: 0, ...shapes }).finish(); // prettier-ignore
    return Array.from(near, (i) => posed(skin, i));
  };

  it("names the middle and the corners of the lip line", () => {
    const { center, L, R } = h.mouth;
    expect(center.x).toBe(0);
    expect(L.x).toBeGreaterThan(0.02);
    expect(R.x).toBeCloseTo(-L.x, 5);
    expect(center.z).toBeGreaterThan(L.z);
  });
  it("closes the lips from corner to corner, and keeps them closed with every other shape of a wind player", () => {
    const teeth = new THREE.Box3().setFromBufferAttribute(h.meshes.teethUpper!.geometry.attributes.position as THREE.BufferAttribute);
    /** How many places along the mouth let an eye, from the front or 40 degrees from a side, through to the teeth. */
    const through = (points: THREE.Vector3[]) => {
      let holes = 0;
      const ray = new THREE.Ray(), hit = V(), center = h.mouth.center; // prettier-ignore
      for (const from of [-0.7, 0, 0.7]) {
        ray.direction.set(-Math.sin(from), 0, -Math.cos(from));
        for (let x = -0.8; x <= 0.81; x += 0.1) {
          const line = center.y + (h.mouth.L.y - center.y) * x * x, z = center.z + (h.mouth.L.z - center.z) * x * x; // prettier-ignore
          if (from * x < -0.2) continue; // hidden by the lips themselves
          for (let dy = -0.0015; dy <= 0.0015; dy += 0.00015) {
            ray.origin.set(x * h.mouth.L.x, line + dy, z).addScaledVector(ray.direction, -0.3);
            let near = Infinity;
            for (let t = 0; t < points.length; t += 3)
              if (ray.intersectTriangle(points[t]!, points[t + 1]!, points[t + 2]!, false, hit)) near = Math.min(near, hit.distanceTo(ray.origin));
            if (near > 0.3 + z - teeth.max.z + 0.012) holes++;
          }
        }
      }
      return holes;
    };
    expect(through(shape({}))).toBeGreaterThan(0);
    for (const more of [{}, { corners: 1 }, { corners: 1, puff: 1 }, { buzz: 1 }, { buzz: -1 }, { smile: 0.1, wide: 0.12 }]) expect(through(shape({ closed: 1, smile: 0, wide: 0, ...more })), JSON.stringify(more)).toBe(0); // prettier-ignore
    shape({ smile: 0, wide: 0 });
  });
  it("moves both lips together at the corners, so that firm corners do not open the mouth", () => {
    // pairs of points of the upper and the lower lip that rest close to each other
    const at = Array.from(new Set(near)).filter((i) => Math.abs(rest.getX(i)) > 0.6 * h.mouth.L.x && Math.abs(rest.getX(i)) < h.mouth.L.x && Math.abs(rest.getY(i) - h.mouth.center.y) < 0.004); // prettier-ignore
    const place = () => new Map(at.map((i) => [i, posed(skin, i)]));
    shape({});
    const before = place();
    shape({ corners: 1 });
    const after = place();
    let most = 0;
    for (const a of at)
      for (const b of at)
        if (before.get(a)!.distanceTo(before.get(b)!) < 0.002) most = Math.max(most, after.get(a)!.clone().sub(after.get(b)!).sub(before.get(a)!).add(before.get(b)!).length()); // prettier-ignore
    expect(most).toBeLessThan(0.0007);
  });
  it("moves the surface and turns its normals with each shape, and goes back exactly", () => {
    const normal = () => Array.from(skin.geometry.attributes.normal!.array);
    const still = shape({}), flat = normal(); // prettier-ignore
    for (const [name, least] of [
      ["closed", 0.0005],
      ["puff", 0.007],
      ["corners", 0.0012],
      ["buzz", 0.0012],
      ["smile", 0.002],
    ] as const) {
      // prettier-ignore
      const now = shape({ [name]: 1 });
      expect(Math.max(...now.map((p, i) => p.distanceTo(still[i]!))), name).toBeGreaterThan(least);
      expect(
        normal().some((n, i) => Math.abs(n - flat[i]!) > 0.05),
        name,
      ).toBe(true);
    }
    shape({ smile: 0 });
    expect(normal()).toEqual(flat);
  });
});

describe.each(["man", "woman"])("%s: fingers and elbows", (name) => {
  const h = load(name);
  const hold = (side: Side) => {
    const g = side === "R" ? -1 : 1, wrist = V(g * 0.25, 1.1, 0.3); // prettier-ignore
    h.reset().arm(side, wrist, V(g * 0.8, 0.7, -0.4), h.handFrame(side, V(0, 0.1, 1), V(0, -1, 0)));
  };

  /** Somewhere in the reach of a finger's pad; `u` are numbers from 0 to 1. The finger is left there. */
  const somewhere = (side: Side, f: (typeof FINGERS)[number], u: () => number, skin: boolean): THREE.Vector3 => {
    if (f === "thumb") {
      h.finger(side, f, { mcp: 0.1, pip: u(), dip: 0.7 * u() });
      h.turn(`finger1-1.${side}`, 1.2 * u() - 0.6, 1.2 * u() - 0.6, 1.2 * u() - 0.6);
    } else h.finger(side, f, { mcp: 1.4 * u() - 0.3, pip: 0.1 + 1.6 * u(), side: 0.6 * u() - 0.3 });
    return skin ? h.skinPad(side, f) : h.pad(side, f);
  };
  /** The same numbers every time. */
  const numbers = () => {
    let seed = 7;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  };

  it("bends every finger so that its pad, near the bone or on the skin, is on the point", () => {
    const u = numbers();
    for (const s of SIDES)
      for (const f of FINGERS)
        for (const skin of [false, true]) {
          hold(s);
          const left = Array.from({ length: 40 }, () => {
            const point = somewhere(s, f, u, skin);
            h.finger(s, f, {});
            const told = h.bendTo(s, f, point, { skin });
            expect((skin ? h.skinPad(s, f) : h.pad(s, f)).distanceTo(point)).toBeCloseTo(told, 9);
            return told;
          }).sort((a, b) => a - b);
          // exact but for a finger curled so far that its pad is under its own knuckle: there it stays calm instead
          expect(left[f === "thumb" ? 39 : 28]!, `${s} ${f}`).toBeLessThan(2e-5);
          expect(left[39]!, `${s} ${f}`).toBeLessThan(0.0015);
        }
  });
  it("has the pad of the skin on the skin", () => {
    const skin = h.meshes.skin!, count = skin.geometry.attributes.position!.count; // prettier-ignore
    for (const s of SIDES)
      for (const f of FINGERS) {
        h.reset().finish();
        const pad = h.skinPad(s, f);
        let near = Infinity;
        for (let i = 0; i < count; i++) near = Math.min(near, V().fromBufferAttribute(skin.geometry.attributes.position!, i).distanceTo(pad)); // prettier-ignore
        expect(near, `${s} ${f}`).toBeLessThan(0.004);
        expect(pad.distanceTo(h.pad(s, f))).toBeLessThan(0.012);
      }
  });
  it("never jumps, wherever the point goes in reach and two centimetres out of it", { timeout: 20000 }, () => {
    const u = numbers();
    for (const s of SIDES)
      for (const f of FINGERS)
        for (const skin of [false, true]) {
          hold(s);
          const joints = [2, 3].map((k) => `finger${FINGERS.indexOf(f) + 1}-${k}.${s}`);
          const pose = (point: THREE.Vector3) => {
            h.bendTo(s, f, point, { skin });
            return [...joints.map((n) => h.at(n)), h.pad(s, f)];
          };
          const moved = (a: THREE.Vector3[], b: THREE.Vector3[]) => Math.max(...a.map((p, i) => p.distanceTo(b[i]!)));
          const end = () => somewhere(s, f, u, skin).add(V(u() - 0.5, u() - 0.5, u() - 0.5).multiplyScalar(0.04));
          for (let line = 0; line < 12; line++) {
            const from = end(), to = end(), steps = Math.ceil(from.distanceTo(to) / 0.0005); // prettier-ignore
            let a = from, pa = pose(a); // prettier-ignore
            for (let k = 1; k <= steps; k++) {
              const next = from.clone().lerp(to, k / steps), pn = pose(next); // prettier-ignore
              if (f === "thumb") expect(moved(pa, pn), `${s} thumb`).toBeLessThan(0.0025);
              else if (moved(pa, pn) > 0.003) {
                // steep beside its own knuckle: halve the step, and the move must melt away
                let b = next, x = a, px = pa, pb = pn; // prettier-ignore
                for (let halves = 0; halves < 12; halves++) {
                  const m = x.clone().lerp(b, 0.5), pm = pose(m); // prettier-ignore
                  if (moved(px, pm) > moved(pm, pb)) [b, pb] = [m, pm];
                  else [x, px] = [m, pm];
                }
                expect(moved(px, pb), `${s} ${f}`).toBeLessThan(0.0003);
              }
              [a, pa] = [next, pn];
            }
          }
        }
  });
  it("bends a finger the same way whatever was drawn before", () => {
    for (const f of FINGERS) {
      hold("R");
      const point = h.finger("R", f, { mcp: 0.5, pip: 0.6 }).pad("R", f);
      const after = (mcp: number, pip: number) => {
        h.finger("R", f, { mcp, pip }).bendTo("R", f, point);
        return h.at(`finger${FINGERS.indexOf(f) + 1}-3.R`);
      };
      expect(after(1.4, 1.7).distanceTo(after(0, 0))).toBeLessThan(1e-9);
    }
  });
  it("hangs the elbow as low as asked", () => {
    for (const s of SIDES) {
      const g = s === "R" ? -1 : 1;
      h.reset();
      const wrist = h.at(`upperarm01.${s}`).add(V(g * 0.05, -0.15, 0.3));
      const at = [0, 0.5, 1].map((lift) => {
        h.reset().arm(s, wrist, h.elbow(s, wrist, lift));
        expect(h.at(`wrist.${s}`).distanceTo(wrist)).toBeLessThan(1e-4);
        return h.at(`lowerarm01.${s}`);
      });
      expect(at[1]!.y).toBeGreaterThan(at[0]!.y + 0.02);
      expect(at[2]!.y).toBeGreaterThan(at[1]!.y + 0.02);
      expect(at[2]!.x * g).toBeGreaterThan(at[0]!.x * g);
    }
  });
});

describe("elbow", () => {
  const h = load("man");
  it("follows the wrist without a jump in front of the chest, beside it and overhead", () => {
    const degree = Math.PI / 180;
    for (const s of SIDES)
      for (const lift of [0, 0.5, 1]) {
        const g = s === "R" ? -1 : 1, from = h.reset().at(`upperarm01.${s}`); // prettier-ignore
        const elbow = (out: number, up: number) => {
          const wrist = from.clone().add(V(g * Math.sin(out * degree) * Math.cos(up * degree), Math.sin(up * degree), Math.cos(out * degree) * Math.cos(up * degree)).multiplyScalar(0.45)); // prettier-ignore
          h.reset().arm(s, wrist, h.elbow(s, wrist, lift));
          return h.at(`lowerarm01.${s}`);
        };
        let most = 0;
        for (let out = -90; out <= 110; out += 10)
          for (let up = -90; up <= 90; up += 10) {
            const here = elbow(out, up);
            for (const next of [elbow(out + 1, up), elbow(out, up + 1), elbow(out - 1, up), elbow(out, up - 1)])
              most = Math.max(most, here.distanceTo(next));
          }
        expect(most, `${s}, lift ${lift}`).toBeLessThan(0.012); // metres for a degree
      }
  });
  it("turns with the person", () => {
    const at = (yaw: number) => {
      const q = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), yaw);
      h.reset().hips(V(), q);
      const wrist = h.at("upperarm01.R").add(V(-0.1, -0.1, 0.35).applyQuaternion(q));
      return h.elbow("R", wrist, 0.4).sub(h.at("upperarm01.R")).applyQuaternion(q.invert());
    };
    expect(at(1.3).distanceTo(at(0))).toBeLessThan(1e-6);
  });
});

describe("Quality", () => {
  const run = (q: Quality, dt: number, frames: number) => {
    let changes = 0;
    for (let i = 0; i < frames; i++) changes += +q.step(dt);
    return changes;
  };
  it("gets coarser while slow, stops at its floor, and finds the way back twice", () => {
    const q = new Quality();
    expect(run(q, 0.06, 200)).toBe(3);
    expect(q.scale).toBeCloseTo(0.75 ** 3);
    for (let again = 0; again < 2; again++) {
      expect(run(q, 0.016, 400)).toBe(1);
      expect(q.scale).toBe(1);
      expect(run(q, 0.06, 20)).toBe(1);
    }
    expect(run(q, 0.016, 2000)).toBe(0);
  });
  it("does not mind a held picture or a page that was away, but does help a very slow machine", () => {
    const q = new Quality();
    expect(run(q, 0, 100) + run(q, 30, 1) + run(q, 0.016, 100)).toBe(0);
    expect(run(q, 0.7, 20)).toBe(1);
  });
});
