/** Numbered notation in the real renderer: marks over and under the digits, one staff of a piano, and the header's room. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput, type RenderPart } from "../src/render";
import { uniformMap, type SourceNote } from "@audiorective/score";

const paint = { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" };
let id = 0;
const n = (pitch: number, start: number, duration: number): SourceNote => ({ id: `m${id++}`, pitch, start, duration });

/** Two bars of 4/4 in E flat: low and high notes so dots and underlines hang under the digits, and a run of eighths. */
const tune = (): SourceNote[] => [
  n(51, 0, 1),
  n(63, 1, 0.5),
  n(65, 1.5, 0.5),
  n(75, 2, 1),
  n(46, 3, 1),
  n(63, 4, 1),
  n(87, 5, 0.25),
  n(65, 5.25, 0.25),
  n(67, 5.5, 0.5),
  n(70, 6, 2),
];

type Marks = RenderInput["marks"];
function draw(parts: RenderPart[], marks: Marks, width = 1100, measures = 2) {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts,
    map: uniformMap([4, 4], measures),
    width,
    spelling: {},
    frets: {},
    marks,
    repeats: {},
    registry: appRegistry(),
    key: -3,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint,
  };
  const layout = renderScore(host, input);
  return { host, layout, done: () => host.remove() };
}
const rect = (e: Element) => e.getBoundingClientRect();
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const flute = (notes: SourceNote[], notation: RenderPart["notation"] = "numbered"): RenderPart => ({
  clipId: "c",
  trackId: "t",
  instrument: "flute",
  notes,
  notation,
});

test("range marks and dynamics of a numbered line sit under the lowest ink of the row and touch no digit, dot or underline", () => {
  const notes = tune();
  const marks: Marks = {
    notes: { [notes[0].id]: { dynamic: { level: "p" } }, [notes[5].id]: { dynamic: { level: "f" } } },
    ranges: [
      { mark: "hairpin", from: notes[0].id, to: notes[4].id, data: { direction: "crescendo" } },
      { mark: "pedal", from: notes[1].id, to: notes[8].id, data: {} },
      { mark: "rit", from: notes[5].id, to: notes[9].id, data: {} },
    ],
    settings: {},
  };
  const { host, done } = draw([flute(notes)], marks);
  const ranges = [...host.querySelectorAll(".jp-range")];
  expect(ranges.map((r) => r.getAttribute("data-mark")).sort()).toEqual(["hairpin", "pedal", "rit"]);
  const ink = [...host.querySelectorAll("text.jp-digit, circle.jp-oct, line.jp-ul, line.jp-dash, circle.jp-aug")];
  const lowestInk = Math.max(...ink.map((e) => rect(e).bottom));
  for (const r of ranges) {
    expect(rect(r).top, `${r.getAttribute("data-mark")} starts under the lowest ink`).toBeGreaterThan(lowestInk);
    for (const e of ink) expect(overlaps(rect(r), rect(e)), `${r.getAttribute("data-mark")} crosses ${e.tagName} ${e.textContent}`).toBe(false);
  }
  // The dynamics are written under the digits too, and the pedal line below the hairpin and dynamics.
  const dynamics = [...host.querySelectorAll("text")].filter((t) => t.textContent === "p" || t.textContent === "f");
  expect(dynamics.length).toBe(2);
  for (const d of dynamics) expect(rect(d).top).toBeGreaterThan(lowestInk - 1);
  const hairpin = rect(host.querySelector(".jp-hairpin")!);
  const pedal = rect(host.querySelector(".jp-pedal")!);
  expect(pedal.top).toBeGreaterThanOrEqual(hairpin.bottom);
  // A hairpin does not run into the dynamic that starts it.
  expect(overlaps(hairpin, rect(dynamics[0]))).toBe(false);
  done();
});

test("a range mark that crosses a system break is drawn as two pieces and still clears the digits", () => {
  const notes = [...tune(), ...tune().map((x) => n(x.pitch, x.start + 8, x.duration))];
  const marks: Marks = { notes: {}, ranges: [{ mark: "pedal", from: notes[0].id, to: notes[notes.length - 1].id, data: {} }], settings: {} };
  const { host, layout, done } = draw([flute(notes)], marks, 420, 4);
  expect(layout.systems.length).toBeGreaterThan(1);
  const pedals = [...host.querySelectorAll(".jp-pedal")];
  expect(pedals.length).toBe(layout.systems.length);
  const ink = [...host.querySelectorAll("text.jp-digit, circle.jp-oct, line.jp-ul")];
  for (const p of pedals) for (const e of ink) expect(overlaps(rect(p), rect(e))).toBe(false);
  done();
});

test("staccato, accent, tenuto and fermata are drawn over the digit, above its octave dots; nothing the staff draws is dropped", () => {
  const notes = tune();
  const marks: Marks = {
    notes: {
      [notes[0].id]: { staccato: {} },
      [notes[1].id]: { accent: {} },
      [notes[2].id]: { tenuto: {} },
      [notes[3].id]: { fermata: {} }, // an octave up: its dot is under the fermata
      [notes[4].id]: { staccato: {}, accent: {}, tenuto: {}, fermata: {} },
      [notes[5].id]: { "guitar.bend": { semitones: 2 }, "guitar.vibrato": {} },
      [notes[6].id]: { "app.chord": { symbol: "Cm" } },
    },
    ranges: [],
    settings: {},
  };
  // the techniques are for parts with a tab staff, so this tune is a guitar's
  const { host, done } = draw([{ ...flute(notes), instrument: "guitar" }], marks);
  const count = (m: string) => host.querySelectorAll(`.jp-mark[data-mark="${m}"]`).length;
  expect(count("staccato")).toBe(2);
  expect(count("accent")).toBe(2);
  expect(count("tenuto")).toBe(2);
  expect(host.querySelectorAll(".jp-fermata").length).toBe(2);
  expect(host.querySelectorAll(".jp-bend").length).toBe(1);
  expect(host.querySelectorAll(".jp-vibrato").length).toBe(1);
  expect(host.querySelectorAll(".jp-text").length).toBe(1);
  // Every mark is above its digit and its octave dots, and none lies across a digit or dot.
  const digit = (i: number) => host.querySelectorAll("text.jp-digit")[i];
  for (const [i, m] of [
    [0, "staccato"],
    [1, "accent"],
    [2, "tenuto"],
  ] as const) {
    const mark = host.querySelector(`.jp-mark[data-mark="${m}"]`)!;
    expect(rect(mark).bottom, m).toBeLessThanOrEqual(rect(digit(i)).top + 0.5);
  }
  const high = host.querySelectorAll("g.jp-el")[3];
  const dot = rect(high.querySelector("circle.jp-oct")!);
  expect(rect(high.querySelector(".jp-fermata")!).bottom).toBeLessThanOrEqual(dot.top + 0.5);
  const all = [...host.querySelectorAll(".jp-mark")];
  const ink = [...host.querySelectorAll("text.jp-digit, circle.jp-oct")];
  for (const m of all) for (const e of ink) expect(overlaps(rect(m), rect(e)), `${m.getAttribute("class")} over ${e.textContent}`).toBe(false);
  done();
});

test("a piano can number only its right hand: one numbered row, the left hand on its staff, and the header on the numbered row", () => {
  const right = [n(72, 0, 1), n(74, 1, 1), n(76, 2, 2)];
  const left = [n(48, 0, 2), n(43, 2, 2)];
  const piano = (notation: RenderPart["notation"]): RenderPart => ({
    clipId: "c",
    trackId: "t",
    instrument: "piano",
    notes: [...right, ...left],
    notation,
  });
  const a = draw([piano(["numbered", "staff"])], { notes: {}, ranges: [], settings: {} }, 800, 1);
  const rows = [...new Set([...a.host.querySelectorAll(".jp-measure")].map((e) => e.getAttribute("data-row")))];
  expect(rows).toEqual(["0"]);
  expect(a.host.querySelectorAll(".jp-header").length).toBe(1);
  expect(a.host.querySelectorAll("text.jp-digit").length).toBe(3);
  expect(a.host.querySelectorAll('g[class*="jp-hidden"]').length).toBeGreaterThan(0);
  expect(a.layout.numbered.length + a.layout.hits.filter((h) => h.staff === 0).length).toBeGreaterThan(0);
  a.done();
  const b = draw([piano(["staff", "numbered"])], { notes: {}, ranges: [], settings: {} }, 800, 1);
  expect([...new Set([...b.host.querySelectorAll(".jp-measure")].map((e) => e.getAttribute("data-row")))]).toEqual(["1"]);
  expect(b.host.querySelectorAll(".jp-header").length).toBe(1);
  expect(b.host.querySelectorAll("text.jp-digit").length).toBe(2);
  b.done();
  // A single value still means every staff, as before.
  const c = draw([piano("numbered")], { notes: {}, ranges: [], settings: {} }, 800, 1);
  expect(c.host.querySelectorAll("text.jp-digit").length).toBe(5);
  c.done();
});

test("at 390 px the header keeps its distance from the first digit", () => {
  const notes = [n(51, 0, 1), n(63, 1, 1), n(65, 2, 2)];
  const { host, done } = draw([flute(notes)], { notes: { [notes[0].id]: {} }, ranges: [], settings: {} }, 390, 2);
  const header = rect(host.querySelector(".jp-header")!);
  const first = [...host.querySelectorAll("text.jp-digit, text.jp-acc")].map(rect).sort((p, q) => p.left - q.left)[0];
  expect(first.left - header.right).toBeGreaterThanOrEqual(30);
  done();
});

test("a rest bar is one 0 per beat with no dash: four in 4/4, two with a dot in 6/8, evenly spread along the bar", () => {
  for (const [sig, zeros, dots] of [
    [[4, 4], 4, 0],
    [[6, 8], 2, 2],
    [[3, 4], 3, 0],
  ] as const) {
    const host = document.createElement("div");
    document.body.append(host);
    renderScore(host, {
      parts: [flute([], "numbered")],
      map: uniformMap([...sig], 1),
      width: 700,
      spelling: {},
      frets: {},
      marks: { notes: {}, ranges: [], settings: {} },
      repeats: {},
      registry: appRegistry(),
      key: 0,
      concert: false,
      selected: new Set(),
      agentNotes: new Set(),
      paint,
    });
    const digits = [...host.querySelectorAll("text.jp-digit")];
    expect(digits.map((d) => d.textContent)).toEqual(Array(zeros).fill("0"));
    expect(host.querySelectorAll("line.jp-dash").length).toBe(0);
    expect(host.querySelectorAll("circle.jp-aug").length).toBe(dots);
    const xs = digits.map((d) => +d.getAttribute("x")!);
    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.5);
    host.remove();
  }
});
