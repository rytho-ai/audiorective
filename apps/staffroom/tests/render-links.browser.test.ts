/** Slides and hammer-ons / pull-offs on a five-line staff and tab: across a system break, and across voices. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput } from "../src/render";
import { uniformMap, type SourceNote } from "@audiorective/score";

let id = 0;
const n = (pitch: number, start: number, duration: number, voice?: 1 | 2): SourceNote => ({
  id: `k${id++}`,
  pitch,
  start,
  duration,
  ...(voice ? { voice } : {}),
});
const run = (bars: number) => Array.from({ length: bars * 8 }, (_, i) => n(52 + [0, 3, 5, 7, 5, 3, 7, 10][i % 8], i / 2, 0.5));

function draw(
  instrument: "guitar" | "piano",
  notes: SourceNote[],
  techniques: Record<string, Record<string, Record<string, unknown>>>,
  measures: number,
  width = 700,
) {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts: [{ clipId: "c", trackId: "t", instrument, notes }],
    map: uniformMap([4, 4], measures),
    width,
    spelling: {},
    frets: {},
    marks: { notes: techniques, ranges: [], settings: {} },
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
const bar = (x: SourceNote) => Math.floor(x.start / 4);
/** The notes before the first bar of system `s`. */
const before = (notes: SourceNote[], layout: ReturnType<typeof draw>["layout"], s: number) => notes.filter((x) => bar(x) < layout.systems[s].first);
/** Paths of one drawn piece that are not on a staff line: the arcs of a staff are closed curves. */
const arcs = (host: HTMLElement) =>
  [...host.querySelectorAll("path")].filter(
    (p) => (p.getAttribute("d") ?? "").includes("C") && (p as unknown as SVGGraphicsElement).getBBox().width < 120,
  );
const near = (host: HTMLElement, x: number, y: number, r = 40) =>
  [...host.querySelectorAll("path, line")].filter((e) => {
    const b = (e as unknown as SVGGraphicsElement).getBBox();
    return b.width < 120 && b.height < 30 && b.x > x - r && b.x < x + r && b.y > y - r && b.y < y + r && (b.width > 6 || b.height > 6);
  });

test("a slide from the last note of a system to the first of the next is drawn as a piece in each system, on the staff", () => {
  const notes = run(8);
  const probe = draw("guitar", notes, {}, 8);
  const last = before(notes, probe.layout, 1).at(-1)!;
  const { host, layout } = draw("guitar", notes, { [last.id]: { "guitar.slide": {} } }, 8);
  const heads = layout.hits.filter((h) => !h.tab && !h.rest);
  const from = heads.find((h) => h.noteIds.includes(last.id))!;
  const to = heads.find((h) => h.start === from.start + 24)!; // the next eighth (24 ticks) is in the next system
  expect(to).toBeDefined();
  expect(layout.hits.find((h) => h === to)!.measure).toBeGreaterThan(from.measure);
  // a stroke leaves the first note to the right, and another arrives at the second from the left, each in its own system
  const out = near(host, from.x + 20, from.ys[0], 30).length - near(probe.host, from.x + 20, from.ys[0], 30).length;
  const inn = near(host, to.x - 20, to.ys[0], 30).length - near(probe.host, to.x - 20, to.ys[0], 30).length;
  expect(out).toBeGreaterThan(0);
  expect(inn).toBeGreaterThan(0);
});

test("a legato from the last note of a system to the first of the next is an arc in each system, on the staff and on the tab", () => {
  const notes = run(8);
  const probe = draw("guitar", notes, {}, 8);
  const last = before(notes, probe.layout, 2).at(-1)!;
  const { host } = draw("guitar", notes, { [last.id]: { "guitar.legato": {} } }, 8);
  // two staves (five lines and tab) and two systems: four arcs more than the plain score has
  expect(arcs(host).length - arcs(probe.host).length).toBe(4);
});

test("a slide whose first note is in the lower voice and whose voice has no note left leads to the next note of the upper one", () => {
  // bar 1: a held C5 over C4, E4; bar 2: one voice. The E4 of the lower voice slides to the G4 that starts bar 2.
  const low2 = n(64, 2, 2, 2);
  const notes = [n(72, 0, 4, 1), n(60, 0, 2, 2), low2, n(67, 4, 2), n(65, 6, 2)];
  const plain = draw("guitar", notes, {}, 2);
  const marked = draw("guitar", notes, { [low2.id]: { "guitar.slide": {} } }, 2);
  const lines = (h: HTMLElement) => h.querySelectorAll("path, line").length;
  expect(lines(marked.host)).toBeGreaterThan(lines(plain.host));
});

test("a piano that still holds guitar techniques (saved before the rule) draws exactly what it draws without them", () => {
  const techniques = [
    { "guitar.slide": {} },
    { "guitar.legato": {} },
    { "guitar.pm": {} },
    { "guitar.bend": { semitones: 2 } },
    { "guitar.vibrato": {} },
  ] as Record<string, Record<string, unknown>>[];
  const strayOn = (list: SourceNote[]) => Object.fromEntries(list.map((q, i) => [q.id, techniques[i % techniques.length]]));
  const same = (h: HTMLElement) => h.innerHTML.replace(/ id="[^"]*"/g, "").replace(/(url\(#|href="#)[^")]*/g, "$1");
  const notes = run(2);
  const plain = draw("piano", notes, {}, 2);
  const marked = draw("piano", notes, strayOn(notes), 2);
  expect(same(marked.host)).toBe(same(plain.host));
  expect(marked.host.textContent).not.toMatch(/P\.M\./);
  // the same marks on a guitar do draw something
  expect(same(draw("guitar", notes, strayOn(notes), 2).host)).not.toBe(same(draw("guitar", notes, {}, 2).host));
});
