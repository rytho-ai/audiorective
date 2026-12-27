/** Staves of one system keep clear of each other: high notes of a part, with their ledger lines and signs, stay under the staff above, low notes over the staff below. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { type Layout, notationFontsReady, renderScore, type RenderInput, type RenderPart } from "../src/render";
import { type InstrumentId, type MarksData, type SourceNote, uniformMap } from "@audiorective/score";

type Row = [pitch: number, start: number, duration: number, mark?: Record<string, Record<string, unknown>>];
type Box = { left: number; right: number; top: number; bottom: number };

function draw(parts: [InstrumentId, Row[]][], width = 1200) {
  const notes: Record<string, Record<string, Record<string, unknown>>> = {};
  const marks: MarksData = { notes, ranges: [], settings: {} };
  const list: RenderPart[] = parts.map(([instrument, rows], p) => ({
    clipId: `c${p}`,
    trackId: `t${p}`,
    instrument,
    notes: rows.map(([pitch, start, duration, mark], i): SourceNote => {
      if (mark) notes[`${p}n${i}`] = mark;
      return { id: `${p}n${i}`, pitch, start, duration };
    }),
  }));
  const input: RenderInput = {
    parts: list,
    map: uniformMap([4, 4], 2),
    width,
    spelling: {},
    frets: {},
    marks,
    repeats: {},
    registry: appRegistry(),
    key: 0,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint: { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" },
  };
  const host = document.createElement("div");
  document.body.append(host);
  return { host, layout: renderScore(host, input) };
}
const boxOf = (e: Element): Box => {
  const b = (e as unknown as SVGGraphicsElement).getBBox();
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
};
const staff = (layout: Layout, part: number, n: number) => layout.staves.find((s) => s.part === part && s.staff === n)!;
/** The notes of the five-line staves with their stems and ledger lines: the box VexFlow draws for each (a glyph's own box is as tall as its font). */
const written = (host: HTMLElement) => [...host.querySelectorAll('.vf-stavenote rect[opacity="0"]')].map(boxOf);

const BEND = { "guitar.bend": { semitones: 2 } };
const VIB = { "guitar.vibrato": {} };
/** The opening of a rock solo, up to three ledger lines above the staff, and its top note a tenth higher. */
const HIGH: Row[] = [
  [70, 0, 1.5, BEND],
  [76, 1.5, 1.5, VIB],
  [77, 3, 1, BEND],
  [82, 4, 2, BEND],
  [86, 6, 2, VIB],
];
const LOW: Row[] = [
  [40, 0, 1],
  [43, 1, 1],
  [40, 2, 2],
  [43, 4, 1, BEND],
  [40, 5, 1],
  [67, 6, 2, VIB],
];

test("high notes of a guitar stay under the tab of the guitar above it", async () => {
  await notationFontsReady;
  const { host, layout } = draw([
    ["drive", []],
    ["drive", HIGH],
  ]);
  const above = staff(layout, 0, 1).bottom;
  const notes = written(host).filter((b) => b.bottom > above);
  expect(notes.length).toBeGreaterThanOrEqual(HIGH.length);
  expect(Math.min(...notes.map((b) => b.top))).toBeGreaterThan(above);
  // The bend signs written over those notes.
  const signs = [...host.querySelectorAll(".vf-annotation text")].map(boxOf);
  expect(signs).toHaveLength(3);
  expect(Math.min(...signs.map((b) => b.top))).toBeGreaterThan(above);
});

test("low notes of a guitar stay over its tab, and clear of the bend signs written there", async () => {
  await notationFontsReady;
  const { host, layout } = draw([["drive", LOW]]);
  const [upper, tab] = [staff(layout, 0, 0), staff(layout, 0, 1)];
  const notes = written(host);
  const lowest = Math.max(...notes.map((b) => b.bottom));
  expect(lowest).toBeGreaterThan(upper.bottom);
  expect(lowest).toBeLessThan(tab.top);
  // "full" over the tab stands under the note it belongs to, not on it.
  const signs = [...host.querySelectorAll("text")].filter((t) => t.textContent === "full" && !t.closest(".vf-annotation")).map(boxOf);
  expect(signs).toHaveLength(1);
  for (const s of signs) for (const n of notes) if (s.left < n.right && n.left < s.right) expect(s.top).toBeGreaterThan(n.bottom);
});

test("staves with nothing between them stand as close as before", async () => {
  await notationFontsReady;
  const middle: Row[] = [
    [64, 0, 4],
    [67, 4, 4],
  ];
  const { layout } = draw([
    [
      "flute",
      [
        [72, 0, 4],
        [74, 4, 4],
      ],
    ],
    [
      "violin",
      [
        [72, 0, 4],
        [74, 4, 4],
      ],
    ],
    ["drive", middle],
  ]);
  expect(staff(layout, 1, 0).top - staff(layout, 0, 0).top).toBe(86);
  expect(staff(layout, 2, 1).top - staff(layout, 2, 0).top).toBe(90);
});
