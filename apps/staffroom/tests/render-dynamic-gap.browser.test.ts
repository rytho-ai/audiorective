/** A dynamic between the two piano staves clears everything both staves drew in its span, by making room when it has to. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput } from "../src/render";
import { uniformMap, type MarksData, type SourceNote } from "@audiorective/score";

const paint = { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" };
let id = 0;
const note = (pitch: number, start: number, duration: number): SourceNote => ({ id: `d${id++}`, pitch, start, duration });

function draw(notes: SourceNote[], dynamics: Record<string, string>) {
  const host = document.createElement("div");
  document.body.append(host);
  const data: MarksData = {
    notes: Object.fromEntries(Object.entries(dynamics).map(([k, level]) => [k, { dynamic: { level } }])),
    ranges: [],
    settings: {},
  };
  const input: RenderInput = {
    parts: [{ clipId: "c", trackId: "t", instrument: "piano", notes }],
    map: uniformMap([4, 4], 1),
    width: 900,
    spelling: {},
    frets: {},
    marks: data,
    repeats: {},
    registry: appRegistry(),
    key: 0,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint,
  };
  return { host, layout: renderScore(host, input) };
}

// four right-hand quarters, each with a dynamic, over a left hand of two triplets of eighths that climb high with a bracket over each
const score = (pat: number[][]) => {
  const right = [0, 1, 2, 3].map((b) => note(72, b, 1));
  const left = [0, 1].flatMap((half) => pat[half].map((p, i) => note(p, half * 2 + i / 3, 1 / 3)));
  return { right, notes: [...right, ...left] };
};

// two left hands that climb high under the right hand: beamed triplets whose beams and stems reach up toward the upper staff
test.each([
  [
    [52, 57, 60],
    [55, 59, 64],
  ],
  [
    [57, 60, 64],
    [60, 64, 67],
  ],
])("a dynamic between the staves is clear of the triplet brackets, beams and left-hand notes in its span (%j)", (...pat) => {
  const { right, notes } = score(pat);
  const names = ["p", "mf", "f", "mp"];
  const base = draw(notes, {});
  const { host, layout } = draw(notes, Object.fromEntries(right.map((n, i) => [n.id, names[i]])));
  expect(host.querySelectorAll("g.vf-tuplet").length).toBeGreaterThan(0);
  // every drawn piece (head, stem, flag, ledger line, bracket, number, beam) of a note, tuplet or beam
  const pieces = [...host.querySelectorAll("g.vf-stavenote, g.vf-tuplet, g.vf-beam")].flatMap((g) => [
    ...g.querySelectorAll("path, rect, text, line"),
  ]);
  expect(pieces.length).toBeGreaterThan(10);
  // Glyphs (note heads, the tuplet number) come as em boxes much taller than their ink: only a 12 px band around the middle of those counts.
  const ink = (el: Element) => {
    const b = (el as unknown as SVGGraphicsElement).getBBox();
    return el.tagName === "text" ? { x: b.x, y: b.y + b.height / 2 - 6, width: b.width, height: b.height } : b;
  };
  const hit: string[] = [];
  for (const name of names) {
    const text = [...host.querySelectorAll("text")].find((t) => t.textContent === name)!;
    expect(text).toBeTruthy();
    const full = text.getBBox();
    // the letters themselves, without the empty top and bottom of the font's box
    const box = { x: full.x, width: full.width, y: full.y + full.height * 0.15, height: full.height * 0.7 };
    for (const el of pieces) {
      const b = ink(el);
      const h = el.tagName === "text" ? 12 : b.height;
      if (b.width > 0 && h > 0 && b.x < box.x + box.width && b.x + b.width > box.x && b.y < box.y + box.height && b.y + h > box.y)
        hit.push(`${name} meets ${el.tagName} in ${el.parentElement?.getAttribute("class")}`);
    }
  }
  expect(hit).toEqual([]);
  // the lower staff was moved down to make that room
  const lower = (l: typeof layout) => l.staves.find((s) => s.staff === 1)!.top - l.staves.find((s) => s.staff === 0)!.bottom;
  expect(lower(layout)).toBeGreaterThanOrEqual(lower(base.layout));
  base.host.remove();
  host.remove();
});

test("a dynamic with plenty of room does not widen the gap between the staves", () => {
  const right = note(72, 0, 1);
  const base = draw([right, note(48, 0, 4)], {});
  const withDyn = draw([right, note(48, 0, 4)], { [right.id]: "p" });
  expect(withDyn.layout.height).toBe(base.layout.height);
  base.host.remove();
  withDyn.host.remove();
});
