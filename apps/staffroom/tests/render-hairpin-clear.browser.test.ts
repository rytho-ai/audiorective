/** A hairpin under a staff runs under the lowest glyph in its span (down stems included), and makes room above the next staff. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput } from "../src/render";
import { uniformMap, type MarksData, type SourceNote } from "@audiorective/score";

let id = 0;
const note = (pitch: number, start: number, duration = 1): SourceNote => ({ id: `h${id++}`, pitch, start, duration });

function draw(notes: SourceNote[], ranges: MarksData["ranges"], dynamics: Record<string, string> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts: [{ clipId: "c", trackId: "t", instrument: "piano", notes }],
    map: uniformMap([4, 4], 2),
    width: 900,
    spelling: {},
    frets: {},
    marks: { notes: Object.fromEntries(Object.entries(dynamics).map(([k, level]) => [k, { dynamic: { level } }])), ranges, settings: {} },
    repeats: {},
    registry: appRegistry(),
    key: 0,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint: { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" },
  };
  return { host, layout: renderScore(host, input) };
}

const pathYs = (paths: Element[]) =>
  paths.flatMap((p) => [...(p.getAttribute("d") ?? "").matchAll(/[ML]\s*[\d.-]+[ ,]([\d.-]+)/g)].map((m) => Number(m[1])));

// C5 quarters sit above the middle line: their stems point down, past the bottom line of the treble staff
const run = () => [72, 73, 74, 72, 72, 73, 74, 72].map((p, i) => note(p, i));

test("a hairpin under down-stem notes runs below every stem in its span, and the staves are pushed apart for it", () => {
  const notes = run();
  const base = draw([...notes, note(48, 0, 8)], []);
  const marked = draw([...notes, note(48, 0, 8)], [{ mark: "hairpin", from: notes[0].id, to: notes[7].id, data: { direction: "crescendo" } }]);
  const before = new Set([...base.host.querySelectorAll("path")].map((p) => p.getAttribute("d")));
  const added = [...marked.host.querySelectorAll("path")].filter((p) => !before.has(p.getAttribute("d")));
  const ys = pathYs(added);
  expect(ys.length).toBeGreaterThan(0);
  const stems = [...marked.host.querySelectorAll("g.vf-stem")].map((g) => (g as unknown as SVGGraphicsElement).getBBox());
  expect(stems.length).toBeGreaterThan(0);
  const lowestStem = Math.max(...stems.map((b) => b.y + b.height));
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(lowestStem);
  // and it stays between the two staves
  const lower = marked.layout.staves.find((s) => s.staff === 1)!;
  expect(Math.max(...ys)).toBeLessThanOrEqual(lower.top);
  base.host.remove();
  marked.host.remove();
});

test("a dynamic at the start of the hairpin shares its line", () => {
  const notes = run();
  const withDyn = draw(notes, [{ mark: "hairpin", from: notes[0].id, to: notes[7].id, data: { direction: "crescendo" } }], { [notes[0].id]: "p" });
  const text = [...withDyn.host.querySelectorAll("text")].find((t) => t.textContent === "p")!;
  const box = text.getBBox();
  // the hairpin's middle line is within the dynamic's letters
  const paths = [...withDyn.host.querySelectorAll("path")].filter((p) => {
    const b = (p as unknown as SVGGraphicsElement).getBBox();
    return b.width > 300 && b.height < 14 && b.height > 4;
  });
  expect(paths.length).toBeGreaterThan(0);
  const b = (paths[0] as unknown as SVGGraphicsElement).getBBox();
  const middle = b.y + b.height / 2;
  expect(middle).toBeGreaterThan(box.y);
  expect(middle).toBeLessThan(box.y + box.height);
  withDyn.host.remove();
});

test("a hairpin under a staff runs under the slur drawn under the same notes, which VexFlow reports no box for", () => {
  const notes = [60, 62, 64, 65, 67, 65, 64, 62].map((p, i) => note(p, i));
  const slurOver = [{ mark: "slur", from: notes[0].id, to: notes[7].id, data: {} }];
  const hairpin = { mark: "hairpin", from: notes[1].id, to: notes[6].id, data: { direction: "crescendo" } };
  const marked = draw([...notes, note(40, 0, 8)], [...slurOver, hairpin]);
  const paths = [...marked.host.querySelectorAll("path")].map((p) => ({
    d: p.getAttribute("d") ?? "",
    box: (p as unknown as SVGGraphicsElement).getBBox(),
  }));
  const wide = paths.filter(({ box }) => box.width > 150 && box.height > 2 && box.height < 30);
  const strokes = wide.filter(({ d }) => d.split("M").length === 3); // the hairpin: two strokes
  const slur = wide.filter(({ d }) => d.includes("C") && d.split("M").length === 2);
  expect(strokes).toHaveLength(1);
  expect(slur.length).toBeGreaterThan(0);
  const bottom = Math.max(...slur.map(({ box }) => box.y + box.height));
  expect(strokes[0].box.y).toBeGreaterThanOrEqual(bottom + 2);
  marked.host.remove();
});
