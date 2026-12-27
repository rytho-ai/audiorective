/** The contacts fall on the notes: the two fingers, sampled every millisecond through both pieces at three tempos. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createPlayer } from "../src/player";
import { fretPoint, pluckPoint, type Bass } from "../src/bass";
import { PIECES, plan } from "../src/score";

// the player needs only these from the bass; the drawn instrument needs a browser
const bass = { group: new THREE.Group(), setString() {}, swingOf: () => 0, phaseOf: () => 0 } as unknown as Bass;

describe("contacts", () => {
  for (const piece of PIECES)
    for (const bpm of [piece.bpm, 55, 130]) {
      it(`${piece.id} at ${bpm} BPM`, () => {
        const p = plan(piece, bpm);
        const player = createPlayer(bass);
        player.setSong(p);
        let worstFret = 0,
          worstPluck = 0,
          least = Infinity;
        for (const note of p.notes) {
          if (note.fret) {
            const want = fretPoint(note.string, note.fret);
            worstFret = Math.max(worstFret, player.perform(note.at).fretting.point.distanceTo(want));
            // how long it has been there, going back from the note
            let since = 0;
            while (since < 0.2 && player.perform(note.at - since - 0.001).fretting.point.distanceTo(want) <= 0.004) since += 0.001;
            least = Math.min(least, since);
          }
          if (note.pluck !== null) {
            const on = player.perform(note.at).plucking;
            expect(on.touching).toBe(true);
            expect(on.finger).toBe(note.pluck);
            worstPluck = Math.max(worstPluck, on.point.distanceTo(pluckPoint(note.string)));
            const after = player.perform(note.at + 0.006).plucking;
            expect(after.touching).toBe(false);
            expect(after.point.distanceTo(pluckPoint(note.string))).toBeGreaterThan(0.005);
          }
        }
        console.log(
          `${piece.id} ${bpm}: fret ${(worstFret * 1000).toFixed(2)} mm, settled ${(least * 1000).toFixed(0)} ms, pluck ${(worstPluck * 1000).toFixed(2)} mm`,
        );
        expect(worstFret).toBeLessThanOrEqual(0.004);
        expect(least).toBeGreaterThanOrEqual(0.015);
        expect(worstPluck).toBeLessThanOrEqual(0.004);
      });
    }

  it("never jumps: neither finger moves faster than a hand can between frames", () => {
    for (const piece of PIECES) {
      const p = plan(piece);
      const player = createPlayer(bass);
      player.setSong(p);
      const last = [new THREE.Vector3(), new THREE.Vector3()];
      let fastest = 0,
        when = 0;
      for (let t = 0; t < p.duration; t += 0.001) {
        const s = player.perform(t);
        const step = Math.max(last[0]!.distanceTo(s.fretting.point), last[1]!.distanceTo(s.plucking.point));
        if (t && step > fastest) ((fastest = step), (when = t));
        last[0]!.copy(s.fretting.point);
        last[1]!.copy(s.plucking.point);
      }
      // 8 mm in a millisecond is 8 m/s
      console.log(`${piece.id}: fastest ${(fastest * 1000).toFixed(1)} mm per ms at ${when.toFixed(3)} s`);
      expect(fastest).toBeLessThan(0.008);
    }
  });
});
