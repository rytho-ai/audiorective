/**
 * The grips that are kept in src/studio/grips.json (see grips.ts). After a change to the search, the guitar or the pieces, write them
 * again: `BAKE=1 pnpm vitest run --project player -u tests/grips.test.ts` (some minutes), then `pnpm prettier --write` that file.
 */
import { describe, expect, it } from "vitest";
import { hands, watch, wristBend } from "./measure";
import { rig } from "./rig";
import { firstHigh, grips, packGrip, packHold, unpackHold } from "../src/studio/grips";
import type { Grip } from "../src/studio/hand";
import { FRETS, fretX, UNIT } from "../src/studio/neck";
import { blankHands, fingered, handsAt } from "../src/studio/score";
import { NOTES, PERIODS, PIECES, work } from "../src/studio/stagehand";

const bake = !!import.meta.env.BAKE;
const list = (rows: string[], indent: string) => `[\n${rows.map((r) => indent + "  " + r).join(",\n")}\n${indent}]`;

describe.runIf(bake)("the grips", () => {
  it("are worked out and written down", { timeout: 600_000 }, async () => {
    const r = rig(),
      { guitarist } = r,
      look = watch(r, /^fretting/),
      skin = hands(r);
    /** What a grip costs, with what its real skin does in the wood and the strings, which the search only knows roughly. */
    const worth = (grip: Grip, finger: number, string: number, fret: number): number => {
      const hold = { t: 0, grip, pressed: [{ finger, string, fret }], position: fret - finger, string };
      guitarist.apply(handsAt({ notes: [], holds: [hold] }, 1, 0, grip, blankHands(grip)), {
        nod: 0,
        sway: 0,
        look: 0.6,
        breath: 0.5,
        going: 1,
        life: 1,
      });
      const wood = Math.max(0, ...Object.values(look({}))),
        through = Math.max(...["thumb", "index", "middle", "ring", "pinky", "palm"].filter((_, i) => i !== finger + 1).map((n) => skin.through(n)));
      return grip.cost + 15 * (Math.max(0, wood * 1000 - 1.8) + Math.max(0, through * 1000 - 0.8) + 0.5 * Math.max(0, wristBend(r.human) - 41));
    };
    /** How differently two grips a fret apart hold the hand, but for the way along the neck: a slide goes from one to the other. */
    const unlike = (a: Grip, b: Grip, frets: number[]) => {
      const move = b.wrist.clone().sub(a.wrist);
      move.x -= (fretX(frets[1]!) - fretX(frets[0]!)) * UNIT;
      const far = (p: number[], q: number[]) => p.reduce((sum, v, i) => sum + (v - q[i]!) ** 2, 0);
      return (
        (move.length() / 0.006) ** 2 +
        (a.turn.angleTo(b.turn) / 0.1) ** 2 +
        60 * far(a.thumb, b.thumb) + // the thumb has two ways to lie, and between them it goes through the strings
        4 * far(a.curls.flat(), b.curls.flat())
      );
    };
    /**
     * One finger along one string. From the best grip of each fret the hand is led to all the others, which gives many grips for a fret;
     * of these the cheapest way along the string is kept, so that a slide is one movement.
     */
    const along = (finger: number, string: number): Grip[] => {
      const first = firstHigh(finger),
        count = FRETS - first + 1;
      const at = (i: number, from?: Grip, tries?: boolean) =>
        guitarist.search([{ finger, string, fret: first + i }], 12 + i, string, from, undefined, tries);
      const rows = Array.from({ length: count }, (_, seed) => {
        const row: Grip[] = [];
        row[seed] = at(seed);
        for (let i = seed + 1; i < count; i++) row[i] = at(i, row[i - 1], false);
        for (let i = seed - 1; i >= 0; i--) row[i] = at(i, row[i + 1], false);
        return row;
      });
      interface Way {
        cost: number;
        grips: Grip[];
      }
      let ways: Way[] = rows.map((row) => ({ cost: worth(row[0]!, finger, string, first), grips: [row[0]!] }));
      for (let i = 1; i < count; i++)
        ways = rows.map((row) => {
          const to = row[i]!,
            own = worth(to, finger, string, first + i);
          const costs = ways.map((w) => w.cost + own + unlike(w.grips[i - 1]!, to, [first + i - 1, first + i])),
            cost = Math.min(...costs);
          return { cost, grips: [...ways[costs.indexOf(cost)]!.grips, to] };
        });
      return ways.reduce((x, y) => (y.cost < x.cost ? y : x)).grips;
    };
    const high = [0, 1, 2, 3].map((finger) => [0, 1, 2, 3, 4, 5].map((string) => along(finger, string).map(packGrip)));
    const pieces = PIECES.map((_, k) => work(k, guitarist.search).holds.map((hold) => JSON.stringify(packHold(hold))));
    const text = `{
  "pieces": ${list(
    pieces.map((p) => list(p, "    ")),
    "  ",
  )},
  "high": ${list(
    high.map((strings) =>
      list(
        strings.map((frets) =>
          list(
            frets.map((g) => JSON.stringify(g)),
            "      ",
          ),
        ),
        "    ",
      ),
    ),
    "  ",
  )}
}
`;
    await expect(text).toMatchFileSnapshot("../src/studio/grips.json");
  });
});

describe.skipIf(bake)("the grips that are kept", () => {
  PIECES.forEach((piece, k) =>
    it(`belong to the notes of ${piece.title}`, () => {
      const holds = grips.pieces[k]!.map(unpackHold);
      for (const n of fingered(NOTES[k]!, PERIODS[k])) {
        if (n.finger < 0) continue;
        const hold = holds.find((h) => Math.abs(h.t - n.t) < 1e-4);
        expect(hold, `a grip at ${n.t} s`).toBeDefined();
        expect(hold!.pressed.map((p) => [p.finger, p.string, p.fret])).toContainEqual([n.finger, n.string, n.fret]);
      }
      expect(holds.every((h, i) => !i || h.t > holds[i - 1]!.t)).toBe(true);
    }),
  );
  it("have every high fret of every string", () => {
    expect(grips.high.map((strings) => strings.map((frets) => frets.length))).toEqual(
      [0, 1, 2, 3].map((k) => Array.from({ length: 6 }, () => FRETS - firstHigh(k) + 1)),
    );
  });
});
