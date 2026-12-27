/** The glass bassist through a whole piece: what her fingers reach, how far her limbs fall short, that nothing jumps or passes in. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { rig } from "./rig";
import { watch } from "./measure";
import { PIECES, plan } from "../src/score";
import { stringZ } from "../src/bass";

const mm = (x: number) => (x * 1000).toFixed(2);

export function body(id: string) {
  const piece = PIECES.find((p) => p.id === id)!;
  describe(`glass bassist, ${id}`, () => {
    const song = plan(piece);
    const make = () => {
      const r = rig();
      r.player.setSong(song);
      return r;
    };

    it("puts both pads on their points at every note", () => {
      const { player, bassist } = make();
      let fret = 0,
        pluck = 0,
        thumbs = 0;
      for (const note of song.notes) {
        player.perform(note.at);
        const got = bassist.report;
        if (note.fret) {
          expect(got.fret, `a finger presses at ${note.at}`).not.toBeNull();
          fret = Math.max(fret, got.fret!);
        }
        if (note.pluck !== null) pluck = Math.max(pluck, got.pluck);
        thumbs = Math.max(thumbs, ...got.thumbs);
      }
      console.log(`${id}: at the notes, fretting pad ${mm(fret)} mm, plucking pad ${mm(pluck)} mm, thumbs ${mm(thumbs)} mm`);
      expect(fret).toBeLessThan(0.003);
      expect(pluck).toBeLessThan(0.003);
      expect(thumbs).toBeLessThan(0.012);
    });

    it("keeps the thumb behind the neck and lets idle fingers hover over their strings", () => {
      const { player, human, bass } = make();
      let shallow = -Infinity,
        low = Infinity,
        high = -Infinity,
        count = 0,
        inside = 0;
      for (const n of song.notes) {
        player.perform(n.at);
        const local = (s: "L" | "R", f: "thumb" | "index" | "middle" | "ring" | "pinky") => bass.group.worldToLocal(human.pad(s, f));
        shallow = Math.max(shallow, local("L", "thumb").z);
        // the fingers above the sounding one (or all of them on an open string) are idle
        for (let k = n.fret ? n.finger : 0; k < 4; k++) {
          const p = local("L", (["index", "middle", "ring", "pinky"] as const)[k]!);
          const above = p.z - stringZ(p.x);
          low = Math.min(low, above);
          high = Math.max(high, above);
          count++;
          if (above >= 0.005 && above <= 0.012) inside++;
        }
      }
      console.log(
        `${id}: thumb pad at z ${mm(shallow)} mm at most; idle pads ${mm(low)} to ${mm(high)} mm above the strings, ${inside}/${count} within 5 to 12`,
      );
      expect(shallow).toBeLessThan(-0.008);
      expect(low).toBeGreaterThan(0.003);
      expect(inside / count).toBeGreaterThan(0.8);
    });

    it("reaches by hand too, and eases there from the piece without a jump", () => {
      const { player, bassist, human } = make();
      player.perform(9);
      let step = 0,
        last = human.at("wrist.L");
      for (const [string, fret, position] of [
        [2, 5, 3],
        [0, 3, 1],
        [3, 12, 9],
        [1, 0, 2],
      ] as const) {
        player.live(string, fret, position, true);
        for (let i = 0; i < 90; i++) {
          player.idle(1 / 60, i / 60);
          const now = human.at("wrist.L");
          step = Math.max(step, now.distanceTo(last));
          last = now;
        }
        if (fret) expect(bassist.report.fret!, `string ${string} fret ${fret}`).toBeLessThan(0.004);
        expect(bassist.report.reach).toBeLessThan(0.005);
      }
      console.log(`${id}: by hand, the wrist moves at most ${mm(step)} mm in 1/60 s`);
      expect(step).toBeLessThan(0.08);
    });

    it("reaches and moves without a jump, at 240 frames a second", { timeout: 55000 }, () => {
      const { player, bassist, human } = make();
      const names = ["wrist.L", "wrist.R", "head", "lowerarm01.L", "lowerarm01.R"];
      let last: THREE.Vector3[] = [],
        lastBend: number[] = [],
        lastPads: THREE.Vector3[] = [];
      const worst = { reach: 0, held: 0, wrist: 0, head: 0, elbow: 0, elbowSpeed: 0, pad: 0 };
      const when = { ...worst };
      const note = (key: keyof typeof worst, value: number, t: number) => {
        if (value > worst[key]) ((worst[key] = value), (when[key] = t));
      };
      for (let f = 0; f < song.duration * 240; f++) {
        const t = f / 240;
        player.perform(t);
        const got = bassist.report;
        note("reach", got.reach, t);
        if (got.fret !== null) note("held", got.fret, t);
        const now = names.map((n) => human.at(n));
        const bend = (["L", "R"] as const).map((s) =>
          human
            .at(`lowerarm01.${s}`)
            .sub(human.at(`upperarm01.${s}`))
            .angleTo(human.at(`wrist.${s}`).sub(human.at(`lowerarm01.${s}`))),
        );
        const pads = (["L", "R"] as const).flatMap((s) => (["thumb", "index", "middle", "ring", "pinky"] as const).map((n) => human.pad(s, n)));
        if (f) {
          note("wrist", Math.max(now[0]!.distanceTo(last[0]!), now[1]!.distanceTo(last[1]!)), t);
          note("head", now[2]!.distanceTo(last[2]!), t);
          note("elbow", Math.max(now[3]!.distanceTo(last[3]!), now[4]!.distanceTo(last[4]!)), t);
          note("elbowSpeed", Math.max(...bend.map((b, k) => Math.abs(b - lastBend[k]!))) * 240, t);
          pads.forEach((p, k) => note("pad", p.distanceTo(lastPads[k]!), t));
        }
        last = now;
        lastBend = bend;
        lastPads = pads;
      }
      const at = (k: keyof typeof worst) => `at ${when[k].toFixed(2)} s`;
      console.log(
        `${id}: short ${mm(worst.reach)} mm; pressing pad ${mm(worst.held)} mm ${at("held")}; per 1/240 s: wrist ${mm(worst.wrist)} mm ${at("wrist")}, head ${mm(worst.head)} mm, elbow ${mm(worst.elbow)} mm ${at("elbow")}, finger pad ${mm(worst.pad)} mm ${at("pad")}; elbow ${((worst.elbowSpeed * 180) / Math.PI).toFixed(0)} deg/s ${at("elbowSpeed")}`,
      );
      expect(worst.reach).toBeLessThan(0.005);
      expect(worst.held).toBeLessThan(0.003);
      expect(worst.wrist).toBeLessThan(0.012);
      expect(worst.head).toBeLessThan(0.004);
      expect(worst.elbow).toBeLessThan(0.01);
      expect(worst.pad).toBeLessThan(0.016);
      expect(worst.elbowSpeed).toBeLessThan(12);
    });

    it("lets nothing into the bass", { timeout: 55000 }, () => {
      const { player, human, bass } = make();
      const look = watch(human, bass);
      const worst: Record<string, number> = {};
      for (let t = 0; t < song.duration; t += 0.09) {
        player.perform(t);
        look(worst);
      }
      console.log(
        `${id}: deepest into the bass, mm: ${
          Object.entries(worst)
            .map(([k, v]) => `${k} ${mm(v)}`)
            .join(", ") || "nothing"
        }`,
      );
      // a pressing pad and a strap-borne body give a little
      for (const [part, deep] of Object.entries(worst)) expect(deep, part).toBeLessThan(0.0035);
    });

    it("shows the same pose whenever it is asked", () => {
      const { player, human } = make();
      const pose = (t: number) => {
        player.perform(t);
        return ["head", "wrist.L", "wrist.R", "finger2-3.L", "finger3-3.R", "lowerarm01.L", "foot.L"].flatMap((n) => human.at(n).toArray());
      };
      const first = pose(7.3);
      pose(19);
      pose(0.2);
      expect(pose(7.3)).toEqual(first);
    });
  });
}
