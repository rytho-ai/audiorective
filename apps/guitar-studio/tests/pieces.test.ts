/** The glass guitarist through everything he plays by himself: what touches, what jumps, what passes into the wood. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { rig } from "./rig";
import { onDesk, watch, wristBend } from "./measure";
import { PIECES } from "../src/studio/stagehand";

const mm = (x: number) => +(x * 1000).toFixed(1);
const JOINTS = [
  "wrist.L",
  "wrist.R",
  "lowerarm01.L",
  "lowerarm01.R",
  "head",
  ...[1, 2, 3, 4, 5].flatMap((f) => [`finger${f}-2.R`, `finger${f}-3.R`]),
];
const PADS = ["thumb", "index", "middle", "ring", "pinky"] as const;

const r = rig();
/** Every joint and pad that is watched for jumps. */
const places = () => [...JOINTS.map((n) => r.human.at(n)), ...PADS.map((n) => r.human.pad("R", n)), r.guitarist.tip.clone()];
const hold = (k: number, t: number) => r.hands.song(k, t, 0.42, t, 0);

PIECES.forEach((piece, k) => {
  describe(piece.title, () => {
    it("has every sounding pad and the pick on its string", () => {
      let finger = 0,
        pick = 0,
        pressed = 0;
      for (let t = 0; t < piece.seconds; t += 1 / 60)
        for (const [name, off] of Object.entries(hold(k, t))) {
          if (name === "pick") continue;
          finger = Math.max(finger, off);
          pressed++;
        }
      // the pick is on a string when the note sounds, and clear of them between
      for (let t = 0; t < piece.seconds - 0.01; t += piece.beat / (k ? 1 : 2)) pick = Math.max(pick, hold(k, t).pick!);
      console.log(`${piece.title}: worst pressing pad ${mm(finger)} mm over ${pressed} samples, pick at its notes ${mm(pick)} mm`);
      expect(finger).toBeLessThan(0.001);
      expect(pick).toBeLessThan(0.002);
    });

    it("moves without a jump, also round its end", () => {
      let last: THREE.Vector3[] | undefined,
        worst = 0,
        which = "",
        head = 0;
      for (let t = 0; t < piece.seconds * (k ? 1 : 1.2); t += 1 / 60) {
        hold(k, t);
        const now = places();
        last?.forEach((p, i) => {
          const step = p.distanceTo(now[i]!);
          if (JOINTS[i] === "head") head = Math.max(head, step);
          if (step <= worst) return;
          worst = step;
          which = `${[...JOINTS, ...PADS, "pick"][i]} at ${t.toFixed(2)} s`;
        });
        last = now;
      }
      console.log(`${piece.title}: fastest ${mm(worst)} mm in 1/60 s (${which}), the head ${mm(head)} mm`);
      expect(worst).toBeLessThan(0.03);
      expect(head).toBeLessThan(0.006);
    });

    it("keeps out of the wood with a straight enough wrist", () => {
      const look = watch(r);
      const worst: Record<string, number> = {};
      let bend = 0;
      for (let t = 0; t < piece.seconds; t += 0.11) {
        hold(k, t);
        look(worst);
        bend = Math.max(bend, wristBend(r.human));
      }
      console.log(
        `${piece.title}: wrist ${bend.toFixed(0)} deg at most; into the wood, mm: ${
          Object.entries(worst)
            .map(([part, d]) => `${part} ${mm(d)}`)
            .join(", ") || "nothing"
        }`,
      );
      for (const [part, deep] of Object.entries(worst)) expect(deep, part).toBeLessThan(part === "legs" ? 0.001 : 0.0035);
      expect(bend).toBeLessThan(45);
    });

    it("keeps his knees, the desk and the guitar apart", () => {
      const legs = watch(r, /^legs$/);
      const worst: Record<string, number> = {};
      let him = 0,
        wood = 0;
      for (let t = 0; t < piece.seconds; t += 0.4) {
        hold(k, t);
        legs(worst);
        const desk = onDesk(r);
        him = Math.max(him, desk.him);
        wood = Math.max(wood, desk.guitar);
      }
      console.log(`${piece.title}: points in the desk: his ${him}, the guitar's ${wood}; legs in the guitar ${mm(worst.legs ?? 0)} mm`);
      expect(him).toBe(0);
      expect(wood).toBe(0);
      expect(worst.legs ?? 0).toBeLessThan(0.001);
    });

    it("shows the same pose whenever it is asked", () => {
      const pose = (t: number) => {
        hold(k, t);
        return places().flatMap((p) => p.toArray());
      };
      const first = pose(3.21);
      pose(7.9);
      hold(1 - k, 0.4);
      pose(0);
      expect(pose(3.21)).toEqual(first);
    });
  });
});
