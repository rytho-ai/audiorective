/** Numbered notation in the real renderer: a known melody in E flat major in 4/4, measured in the SVG it draws. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput } from "../src/render";
import type { Notation } from "../src/notation";
import { uniformMap, type SourceNote } from "@audiorective/score";

const paint = { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" };
let id = 0;
const n = (pitch: number, start: number, duration: number, voice?: 1 | 2): SourceNote => ({
  id: `j${id++}`,
  pitch,
  start,
  duration,
  ...(voice ? { voice } : {}),
});

// E flat is 1. Bar 1: 1, an eighth pair 2 3, a raised 4 (A natural), 5. Bar 2: dotted 5, an eighth 1 an octave up, a half 2 an octave up.
// Bar 3: 5 an octave below, a triplet of eighths 1 2 3, a half 5.
const melody = () => [
  n(63, 0, 1),
  n(65, 1, 0.5),
  n(67, 1.5, 0.5),
  n(69, 2, 1),
  n(70, 3, 1),
  n(70, 4, 1.5),
  n(75, 5.5, 0.5),
  n(77, 6, 2),
  n(58, 8, 1),
  n(63, 9, 1 / 3),
  n(65, 9 + 1 / 3, 1 / 3),
  n(67, 9 + 2 / 3, 1 / 3),
  n(70, 10, 2),
];

function draw(notes: SourceNote[], notation: Notation, selected: string[] = []) {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts: [{ clipId: "c", trackId: "t", instrument: "flute", notes, notation }],
    map: uniformMap([4, 4], 3),
    width: 1100,
    spelling: {},
    frets: {},
    marks: { notes: {}, ranges: [], settings: {} },
    repeats: {},
    registry: appRegistry(),
    key: -3,
    concert: false,
    selected: new Set(selected),
    agentNotes: new Set(),
    paint,
  };
  const layout = renderScore(host, input);
  return { host, layout, done: () => host.remove() };
}

const digits = (host: HTMLElement) =>
  [...host.querySelectorAll<SVGTextElement>("text.jp-digit")].sort((a, b) => +a.getAttribute("x")! - +b.getAttribute("x")!);

test("the melody reads 1 2 3 #4 5 / 5. 1 2 / 5 1 2 3 5 as digits, with dots, underlines, accidental, augmentation dot and a triplet bracket", () => {
  const { host, done } = draw(melody(), "numbered");
  const all = digits(host).map((d) => d.textContent);
  // two measures of the first system show; bar 3 may be on the next system but is in the same SVG
  expect(all).toEqual(["1", "2", "3", "4", "5", "5", "1", "2", "5", "1", "2", "3", "5"]);
  const byText = digits(host);
  // octave dots: bar 2's 1 and 2 are one octave up (dots above), bar 3's first 5 is one octave below (dot below)
  const dots = [...host.querySelectorAll<SVGCircleElement>("circle.jp-oct")].map((c) => ({
    dir: c.getAttribute("data-dir"),
    x: +c.getAttribute("cx")!,
  }));
  expect(dots.filter((d) => d.dir === "up")).toHaveLength(2);
  expect(dots.filter((d) => d.dir === "down")).toHaveLength(1);
  const fiveBelow = byText[8];
  expect(Math.abs(dots.find((d) => d.dir === "down")!.x - +fiveBelow.getAttribute("x")!)).toBeLessThan(0.5);
  // the dots above sit above the digit's top, the dot below under its baseline
  const up = host.querySelector<SVGCircleElement>('circle.jp-oct[data-dir="up"]')!;
  const sameX = byText.find((d) => Math.abs(+d.getAttribute("x")! - +up.getAttribute("cx")!) < 0.5)!;
  expect(+up.getAttribute("cy")!).toBeLessThan(+sameX.getAttribute("y")! - 12);
  // accidental: the A natural is a raised 4
  expect([...host.querySelectorAll(".jp-acc")].map((a) => a.textContent)).toEqual(["♯"]);
  // underlines: the pair 2 3 of bar 1 shares one line spanning both digits, and bar 2's single eighth has its own
  const lines = [...host.querySelectorAll<SVGLineElement>("line.jp-ul")].map((l) => ({
    x1: +l.getAttribute("x1")!,
    x2: +l.getAttribute("x2")!,
    y: +l.getAttribute("y1")!,
  }));
  const pair = lines[0];
  const x2 = +byText[1].getAttribute("x")!;
  const x3 = +byText[2].getAttribute("x")!;
  expect(pair.x1).toBeLessThan(x2);
  expect(pair.x2).toBeGreaterThan(x3);
  expect(lines.filter((l) => l.y === pair.y).length).toBeGreaterThanOrEqual(2);
  // the dotted quarter has an augmentation dot, to the right of its digit and at mid height
  const aug = host.querySelectorAll<SVGCircleElement>("circle.jp-aug");
  expect(aug).toHaveLength(1);
  const five = byText[5];
  expect(+aug[0].getAttribute("cx")!).toBeGreaterThan(+five.getAttribute("x")! + 4);
  // a half note is a dash, at least one beat's width after its digit
  expect(host.querySelectorAll("line.jp-dash")).toHaveLength(2);
  // the triplet has a bracket with its number
  expect([...host.querySelectorAll(".jp-tuplet-n")].map((t) => t.textContent)).toEqual(["3"]);
  // the header names the key and the meter
  expect(host.querySelector(".jp-header")?.textContent).toBe("1=E♭ 4/4");
  // digits keep time: the quarters of bar 1 are not closer than its eighths
  const gap = (i: number) => +byText[i + 1].getAttribute("x")! - +byText[i].getAttribute("x")!;
  expect(gap(0)).toBeGreaterThan(gap(1) * 0.9);
  done();
});

test("the numbers stand at the staff's own columns, are clickable targets, and take the selection colour", () => {
  const notes = melody();
  const staff = draw(notes, "staff");
  const both = draw(notes, "both", [notes[1].id]);
  const num = draw(notes, "numbered", [notes[1].id]);
  // under a staff, a digit is exactly under its note
  const columns = staff.layout.hits.filter((h) => !h.rest).map((h) => h.x);
  const under = both.layout.numbered.filter((h) => !h.rest).map((h) => h.x);
  expect(under).toHaveLength(columns.length);
  under.forEach((x, i) => expect(Math.abs(x - columns[i])).toBeLessThan(0.5));
  // the staff's own hits and the staff are still there in "both"
  expect(both.host.querySelectorAll(".vf-stavenote").length).toBeGreaterThan(0);
  // on its own, no staff note is visible and the hits are the digits (one id each, below the baseline of the staff's lines)
  expect(num.layout.hits.filter((h) => !h.rest)).toHaveLength(13);
  const hidden = [...num.host.querySelectorAll<SVGElement>('g[class*="jp-hidden"]')];
  expect(hidden.length).toBeGreaterThan(0);
  expect(hidden.every((g) => g.getAttribute("display") === "none")).toBe(true);
  const selectedDigit = [...num.host.querySelectorAll("g.jp-el")].find((g) => g.getAttribute("data-start") === String(48))!;
  expect(selectedDigit.querySelector("text")!.getAttribute("fill")).toBe(paint.you);
  [staff, both, num].forEach((r) => r.done());
});

test("two voices stack: voice 2 is drawn one line under voice 1, and a chord stacks its digits highest first", () => {
  const notes = [n(36 + 27, 0, 3, 2), n(70, 0, 1, 1), n(72, 1, 1, 1), n(74, 2, 1, 1), n(63, 3, 1), n(67, 3, 1), n(70, 3, 1)];
  const { host, done } = draw(notes, "numbered");
  const ds = digits(host);
  const first = ds.filter((d) => d.getAttribute("data-degree") === "5" && +d.getAttribute("x")! < 260);
  expect(first.length).toBeGreaterThan(0);
  const v1y = Math.min(...ds.map((d) => +d.getAttribute("y")!));
  const v2 = host.querySelector<SVGGElement>('g.jp-el[data-voice="2"] text')!;
  expect(+v2.getAttribute("y")! - v1y).toBeGreaterThan(30);
  // the chord (1 3 5 of E flat) reads 5 over 3 over 1 at one x
  const chordX = ds
    .filter((d) => +d.getAttribute("x")! > 0)
    .reduce((m, d) => m.set(d.getAttribute("x")!, [...(m.get(d.getAttribute("x")!) ?? []), d]), new Map<string, SVGTextElement[]>());
  const stack = [...chordX.values()].find((g) => g.length === 3)!;
  expect(stack.sort((a, b) => +a.getAttribute("y")! - +b.getAttribute("y")!).map((d) => d.textContent)).toEqual(["5", "3", "1"]);
  done();
});
