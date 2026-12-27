/** Beams follow the beats of the measure, rests or not, and a whole rest hangs from the fourth line. Measured in the SVG the renderer draws. */
import { expect, test } from "vitest";
import { type InstrumentId, type Signature, type SourceNote, parseDrumPattern, uniformMap } from "@audiorective/score";
import { appRegistry } from "../src/app-marks";
import { notationFontsReady, renderScore } from "../src/render";

/** A note of one pitch on every given beat (from 0), each as long as `duration`. */
const at = (starts: number[], duration: number, pitch = 72): SourceNote[] =>
  starts.map((start, i) => ({ id: `${pitch}:${i}`, pitch, start, duration }));

async function draw(instrument: InstrumentId, notes: SourceNote[], signature: Signature = [4, 4], measures = 1) {
  await notationFontsReady;
  const host = document.createElement("div");
  document.body.append(host);
  const layout = renderScore(host, {
    parts: [{ clipId: "c", trackId: "t", instrument, notes }],
    map: uniformMap(signature, measures),
    width: 1200,
    spelling: {},
    frets: {},
    marks: { notes: {}, ranges: [], settings: {} },
    repeats: {},
    registry: appRegistry(),
    key: 0,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint: { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" },
  });
  host.remove();
  return { host, layout };
}

/** The beats of the notes under each beam, beam by beam from the left. */
async function beamed(instrument: InstrumentId, notes: SourceNote[], signature?: Signature) {
  const { host, layout } = await draw(instrument, notes, signature);
  document.body.append(host); // boxes are only measured on the page
  const beams = [...host.querySelectorAll("g.vf-beam")].map((g) => (g as unknown as SVGGraphicsElement).getBBox()).sort((a, b) => a.x - b.x);
  host.remove();
  const heads = layout.hits.filter((h) => !h.rest && !h.tab);
  // A stem is on one side of its head, so a beam ends within a head's width of the notes it joins.
  return beams.map((b) => heads.filter((h) => Math.abs(h.x - b.x - b.width / 2) < b.width / 2 + 14).map((h) => h.start / 48));
}

test("eighths after an eighth rest are beamed in the beats they are in", async () => {
  expect(await beamed("flute", at([0.5, 1, 1.5, 2, 2.5, 3, 3.5], 0.5))).toEqual([
    [1, 1.5],
    [2, 2.5],
    [3, 3.5],
  ]);
});

test("a rest in the middle of the measure does not move the beams after it", async () => {
  // 1 e & a, then a sixteenth rest and three sixteenths, then two beats of four.
  const starts = [0, 0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75];
  expect(await beamed("violin", at(starts, 0.25))).toEqual([
    [0, 0.25, 0.5, 0.75],
    [1.25, 1.5, 1.75],
    [2, 2.25, 2.5, 2.75],
    [3, 3.25, 3.5, 3.75],
  ]);
});

test("a rest inside a beat ends the beam", async () => {
  expect(await beamed("flute", at([0, 0.25, 0.75, 1, 1.5], 0.25))).toEqual([[0, 0.25]]);
});

test("in 6/8 the beams keep to the dotted quarters after a rest", async () => {
  expect(await beamed("flute", at([0.5, 1, 1.5, 2, 2.5], 0.5), [6, 8])).toEqual([
    [0.5, 1],
    [1.5, 2, 2.5],
  ]);
});

test("a triplet of a note and a rest does not move the beams after it", async () => {
  const third = 1 / 3;
  const groups = await beamed("flute", at([0, 1, 1 + third, 1 + 2 * third, 2, 2.5], third));
  expect(groups.map((g) => g.map((b) => Math.round(b * 3)))).toEqual([[3, 4, 5]]);
});

test("the hands of a drum kit are beamed by the beat after a rest", async () => {
  const { notes } = parseDrumPattern("hh: .xxxxxxx", { cell: "8" });
  expect(await beamed("drums", notes)).toEqual([
    [1, 1.5],
    [2, 2.5],
    [3, 3.5],
  ]);
});

test("a measure without rests is beamed as before", async () => {
  expect(await beamed("flute", at([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], 0.5))).toEqual([
    [0, 0.5],
    [1, 1.5],
    [2, 2.5],
    [3, 3.5],
  ]);
});

const SPACE = 10; // between two staff lines

test.each(["flute", "viola", "cello", "piano", "drive", "drums"] satisfies InstrumentId[])(
  "an empty measure of %s has its rest on the fourth line",
  async (instrument) => {
    const { layout } = await draw(instrument, []);
    const rests = layout.hits.filter((h) => h.rest && !h.tab);
    const staves = layout.staves.filter((s) => !s.tab);
    expect(rests).toHaveLength(staves.length);
    for (const s of staves) expect(rests.find((h) => h.staff === s.staff)!.ys).toEqual([s.top + SPACE]);
  },
);

test("shorter rests stay on the middle line", async () => {
  const { layout } = await draw("flute", at([0], 1));
  const [staff] = layout.staves;
  const rests = layout.hits.filter((h) => h.rest);
  expect(rests.length).toBeGreaterThan(0);
  for (const h of rests) expect(h.ys).toEqual([staff.top + 2 * SPACE]);
});
