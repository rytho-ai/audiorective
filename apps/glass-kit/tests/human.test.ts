import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { LOOKS } from "../src/glass";
import { FINGERS, Human, type Side } from "../src/human";

const load = (name: string) =>
  new Human(new Uint8Array(readFileSync(new URL(`../assets/${name}.bin`, import.meta.url))).buffer, { url: "", look: LOOKS.ice });
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const SIDES = ["L", "R"] as const satisfies readonly Side[];

describe.each(["man", "woman", "man-stage", "woman-stage"])("%s", (name) => {
  const h = load(name);

  it("stands on the floor at the height of a person, right hand at negative x", () => {
    const box = new THREE.Box3();
    for (const m of Object.values(h.meshes))
      box.union(new THREE.Box3().setFromBufferAttribute(m.geometry.attributes.position as THREE.BufferAttribute));
    expect(box.min.y).toBeGreaterThan(-0.03);
    expect(box.max.y).toBeGreaterThan(1.65);
    expect(box.max.y).toBeLessThan(1.9);
    expect(h.rest["wrist.R"]!.x).toBeLessThan(0);
  });
  it("gives every point of its skin and cloth to bones that exist, with weights that add up", () => {
    for (const m of Object.values(h.meshes)) {
      const w = m.geometry.attributes.skinWeight!, i = m.geometry.attributes.skinIndex!; // prettier-ignore
      for (let k = 0; k < w.count; k += 7) {
        expect(w.getX(k) + w.getY(k) + w.getZ(k) + w.getW(k)).toBeCloseTo(1, 2);
        expect(Math.max(i.getX(k), i.getY(k), i.getZ(k), i.getW(k))).toBeLessThan(m.skeleton.bones.length);
      }
    }
  });
  it("puts wrists and ankles where they are asked to be, and says when it cannot", () => {
    for (let k = 0; k < 60; k++) {
      h.reset()
        .hips(V(0.02 * Math.sin(k), -0.03, 0))
        .spine(0.1 * Math.sin(k * 0.7), 0.2 * Math.sin(k * 0.3));
      for (const s of SIDES) {
        const g = s === "R" ? -1 : 1, wrist = V(g * (0.2 + 0.1 * Math.sin(k * 1.3)), 1.16 + 0.12 * Math.sin(k * 0.9), 0.28), ankle = V(g * 0.12, 0.1 + 0.08 * Math.abs(Math.sin(k)), 0.05); // prettier-ignore
        expect(h.arm(s, wrist, V(g * 0.8, 0.7, -0.4))).toBeLessThan(1e-6);
        expect(h.leg(s, ankle, V(g * 0.14, 0.5, 1), V(0, 0, 1))).toBeLessThan(1e-6);
        expect(h.at(`wrist.${s}`).distanceTo(wrist)).toBeLessThan(1e-4);
        expect(h.at(`foot.${s}`).distanceTo(ankle)).toBeLessThan(1e-4);
      }
    }
    expect(h.reset().arm("R", V(-2, 1.4, 0), V(-0.8, 0.7, -0.4))).toBeGreaterThan(0.5);
  });
  it("lays a finger pad on a point in front of it", () => {
    for (const s of SIDES)
      for (const f of FINGERS.slice(1)) {
        const g = s === "R" ? -1 : 1;
        h.reset().arm(s, V(g * 0.25, 1.1, 0.3), V(g * 0.8, 0.7, -0.4), h.handFrame(s, V(0, 0.1, 1), V(0, -1, 0)));
        h.finger(s, f, { mcp: 0.6, pip: 0.8 });
        const point = h.pad(s, f).add(V(0, 0.006, -0.008));
        expect(h.touch(s, f, point), `${s} ${f}`).toBeLessThan(0.003);
      }
  });
  it("draws the same pose whatever came before", () => {
    const pose = () => { h.reset().spine(0.1, 0.2).head(-0.1, 0.3); h.arm("L", V(0.3, 1.2, 0.3), V(0.8, 0.7, -0.4)); h.finish(); return h.at("wrist.L").toArray(); }; // prettier-ignore
    const first = pose();
    h.reset().spine(-0.4).head(0.4).finish();
    expect(pose()).toEqual(first);
  });
});
