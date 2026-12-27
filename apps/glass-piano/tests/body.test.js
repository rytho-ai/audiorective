/** What he sits on, wears and stands on: shirt over trousers, legs under the keys, the shoe on the pedal, no finger in a black key. */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { outsideOf } from "../src/drape.js";
import { DECK, surface, U } from "../src/motion.js";
import { PEDAL } from "../src/pianist.js";
import { END } from "../src/player.js";
import { isBlack, keyX, songs } from "../src/score.js";
import { at, load } from "./harness.js";
import { mm } from "./measure.js";

const { pianist, player } = load();
const { human } = pianist;
const placed = (mesh, list) => list.map((i) => mesh.localToWorld(mesh.getVertexPosition(i, new THREE.Vector3())));

describe("body", () => {
  it("wears his shirt over the trousers through both pieces", () => {
    const shirt = human.meshes.shirt,
      low = pianist.lap;
    expect(low.length).toBeGreaterThan(500);
    let least = Infinity;
    for (let song = 0; song < songs.length; song++) {
      player.setSong(song);
      for (let s = 0; s < 43; s += 6.1) {
        at(player, s);
        const points = placed(shirt, low),
          { out } = outsideOf(human.meshes.trousers, points);
        for (const p of points) least = Math.min(least, out(p)?.far ?? Infinity);
      }
    }
    console.log(`shirt off the trousers: at least ${mm(least)}`);
    expect(least).toBeGreaterThan(0.0005);
  });

  it("has his legs clear of the key bed", () => {
    player.setSong(0);
    let top = 0;
    const all = Array.from({ length: human.meshes.trousers.geometry.attributes.position.count }, (_, i) => i);
    for (const s of [0, 12, 30]) {
      at(player, s);
      for (const p of placed(human.meshes.trousers, all)) if (p.z < 0.092) top = Math.max(top, p.y);
    }
    console.log(`thighs under the key bed: ${mm(DECK - 0.11 - top)} of room`);
    expect(DECK - 0.11 - top).toBeGreaterThan(0.005);
  });

  it("keeps the heels on the floor and the right sole on the pedal, up and down", () => {
    player.setSong(0);
    for (const [pedal, edge] of [
      [false, PEDAL.up],
      [true, PEDAL.down],
    ]) {
      player.pose({ t: 0, dt: 0, bpm: 88, life: 0, pedal });
      const [left, right] = pianist.shoes.map((shoe) => {
        const p = shoe.geometry.attributes.position;
        return Array.from({ length: p.count }, (_, i) => shoe.localToWorld(new THREE.Vector3().fromBufferAttribute(p, i)));
      });
      const lowest = (points) => Math.min(...points.map((p) => p.y));
      expect(Math.abs(lowest(left))).toBeLessThan(0.0015);
      expect(Math.abs(lowest(right))).toBeLessThan(0.004);
      // the sole over the front edge of the pedal, between the two points of it nearest to there
      const near = right.filter((p) => Math.abs(p.x - PEDAL.x) < 0.02),
        ahead = near.filter((p) => p.z < PEDAL.z && p.z > PEDAL.z - 0.02),
        behind = near.filter((p) => p.z > PEDAL.z && p.z < PEDAL.z + 0.02);
      const height = (lowest(ahead) + lowest(behind)) / 2;
      console.log(`pedal ${pedal ? "down" : "up"}: sole ${mm(height - edge)} from its edge`);
      expect(Math.abs(height - edge)).toBeLessThan(0.003);
    }
  });

  it("has no finger deep in a black key", () => {
    const { skinIndex, skinWeight, position } = human.meshes.skin.geometry.attributes,
      bones = human.meshes.skin.skeleton.bones,
      tips = [];
    for (let i = 0; i < position.count; i += 2) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (/^finger\d-[23]/.test(bones[skinIndex.getComponent(i, k)].name)) w += skinWeight.getComponent(i, k);
      if (w > 0.6) tips.push(i);
    }
    const blacks = Array.from({ length: 88 }, (_, i) => i + 21)
      .filter(isBlack)
      .map((n) => [n, keyX(n) * U]);
    const v = new THREE.Vector3();
    let worst = 0;
    for (let song = 0; song < songs.length; song++) {
      player.setSong(song);
      for (let s = 0; s < (END * 30) / 88; s += 1 / 12) {
        const { depths } = at(player, s);
        pianist.mats.clear();
        for (const i of tips) {
          pianist.vertex(i, v);
          if (v.z > 0.008 || v.y > DECK + 0.513 * U) continue;
          for (const [n, x] of blacks) {
            const deep = Math.min(0.289 * U - Math.abs(v.x - x), surface(n, v.z, depths.get(n) ?? 0) - v.y, 0.008 - v.z);
            worst = Math.max(worst, deep);
          }
        }
      }
    }
    console.log(`deepest in a black key: ${mm(worst)}`);
    expect(worst).toBeLessThan(0.0035);
  });
});
