/** Guitar range marks on a numbered line: palm muting, slide and legato across a system break and across voices. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput, type RenderPart } from "../src/render";
import { uniformMap, type SourceNote } from "@audiorective/score";

const paint = { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" };
let id = 0;
const n = (pitch: number, start: number, duration: number): SourceNote => ({ id: `r${id++}`, pitch, start, duration });
type Marks = RenderInput["marks"];

function draw(notes: SourceNote[], marks: Marks, width: number, measures: number) {
  const host = document.createElement("div");
  document.body.append(host);
  const part: RenderPart = { clipId: "c", trackId: "t", instrument: "guitar", notes, notation: "numbered" };
  const layout = renderScore(host, {
    parts: [part],
    map: uniformMap([4, 4], measures),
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
    paint,
  } satisfies RenderInput);
  return { host, layout, done: () => host.remove() };
}
const num = (e: Element, name: string) => Number(e.getAttribute(name));
/** Eighth notes up a scale for `bars` bars of 4/4. */
const run = (bars: number) => Array.from({ length: bars * 8 }, (_, i) => n(60 + (i % 8), i / 2, 0.5));

test("palm muting across a system break: label on the first piece, the dashed line resumes on the next system, the hook ends the last piece", () => {
  const notes = run(4);
  const pm = Object.fromEntries(notes.slice(2, 28).map((x) => [x.id, { "guitar.pm": {} }]));
  const { host, layout, done } = draw(notes, { notes: pm, ranges: [], settings: {} }, 420, 4);
  expect(layout.systems.length).toBeGreaterThan(1);
  expect(host.querySelectorAll("text.jp-pm").length).toBe(1);
  const lines = [...host.querySelectorAll("line.jp-pm-line")];
  expect(lines.map((l) => l.getAttribute("data-system"))).toEqual(layout.systems.map((_, i) => String(i)));
  // the second piece starts at the left of its staff, before the first digit of that system
  const staffLeft = Math.min(
    ...[...host.querySelectorAll(".jp-measure")].filter((m) => m.querySelector(".jp-el")).map((m) => num(m.querySelector(".jp-el")!, "data-x")),
  );
  expect(num(lines[1], "x1")).toBeLessThan(staffLeft + 40);
  // only the last piece has a hook, and it stands at the end of that piece
  const hooks = [...host.querySelectorAll("line.jp-pm-hook")];
  expect(hooks.length).toBe(1);
  expect(hooks[0].getAttribute("data-system")).toBe(String(layout.systems.length - 1));
  expect(num(hooks[0], "x1")).toBeCloseTo(num(lines[lines.length - 1], "x2"), 1);
  done();
});

test("a slide from the last note of a system to the first of the next is drawn as a stub in each", () => {
  const notes = run(4);
  const probe = draw(notes, { notes: {}, ranges: [], settings: {} }, 420, 4);
  const firstOfNext = probe.layout.systems[1].first;
  probe.done();
  const last = notes.filter((x) => Math.floor(x.start / 4) < firstOfNext).at(-1)!;
  const { host, layout, done } = draw(notes, { notes: { [last.id]: { "guitar.slide": {} } }, ranges: [], settings: {} }, 420, 4);
  expect(layout.systems.length).toBeGreaterThan(1);
  const slides = [...host.querySelectorAll("line.jp-slide")];
  expect(slides.map((s) => s.getAttribute("data-system"))).toEqual(["0", "1"]);
  expect(num(slides[1], "x1")).toBeLessThan(num(slides[1], "x2"));
  done();
});

test("a legato whose two notes are in different voices stays with the voice of its first note", () => {
  // bar 1 is written in two voices (a held C5 over C4, E4); bar 2 has one voice, so the lower voice has no note left to lead to
  const high = n(72, 0, 4);
  const low1 = n(60, 0, 2);
  const low2 = n(64, 2, 2);
  const after = n(67, 4, 2);
  const { host, done } = draw(
    [high, low1, low2, after, n(65, 6, 2)],
    { notes: { [low2.id]: { "guitar.legato": {} } }, ranges: [], settings: {} },
    900,
    2,
  );
  const arcs = [...host.querySelectorAll("path.jp-legato")];
  expect(arcs.length).toBe(1);
  const upper = [...host.querySelectorAll('.jp-el[data-voice="1"] text.jp-digit')].map((t) => t.getBoundingClientRect());
  const lower = [...host.querySelectorAll('.jp-el[data-voice="2"] text.jp-digit')].map((t) => t.getBoundingClientRect());
  expect(lower.length).toBeGreaterThan(0);
  const arc = arcs[0].getBoundingClientRect();
  // it runs over the lower voice's digit, not over the upper voice's row of the first bar
  expect(arc.bottom).toBeGreaterThan(Math.max(...upper.slice(0, 1).map((r) => r.bottom)));
  expect(arc.bottom).toBeLessThanOrEqual(Math.min(...lower.map((r) => r.top)) + 0.5);
  done();
});
