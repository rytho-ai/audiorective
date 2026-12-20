/** A dynamic is placed after every note, tie and slur of its system is drawn, so a slur that ends after it is still avoided. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput } from "../src/render";
import { uniformMap, type InstrumentId, type MarksData, type SourceNote } from "@audiorective/score";

let id = 0;
const note = (pitch: number, start: number, duration = 1): SourceNote => ({ id: `s${id++}`, pitch, start, duration });

function draw(notes: SourceNote[], ranges: MarksData["ranges"], dynamics: Record<string, string>, instrument: InstrumentId = "piano") {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts: [{ clipId: "c", trackId: "t", instrument, notes }],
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

const box = (el: Element) => {
  const b = (el as unknown as SVGGraphicsElement).getBBox();
  return { x: b.x, y: b.y, width: b.width, height: b.height };
};

// low right-hand notes with up stems: a long slur under them bows well below the staff, past where the dynamic would stand
const run = () => [40, 45, 45, 48, 45, 45, 45, 40].map((p, i) => note(p, i));

test("a dynamic clears a slur that starts before and ends after its note", () => {
  const notes = run();
  const slur = { mark: "slur", from: notes[0].id, to: notes[7].id, data: {} };
  const { host } = draw([...notes, note(72, 0, 8)], [slur], { [notes[3].id]: "mf" });
  const text = [...host.querySelectorAll("text")].find((t) => t.textContent === "mf")!;
  const full = box(text);
  // the letters themselves, without the empty top and bottom of the font's box
  const letters = { y: full.y + full.height * 0.15, bottom: full.y + full.height * 0.85, x: full.x, right: full.x + full.width };
  const slurs = [...host.querySelectorAll("path")].filter((p) => (p.getAttribute("d") ?? "").includes("C") && box(p).width > 150);
  expect(slurs.length).toBeGreaterThan(0);
  for (const path of slurs) {
    // sample the curve itself, not its box
    const geometry = path as unknown as SVGGeometryElement;
    const total = geometry.getTotalLength();
    for (let i = 0; i <= 200; i++) {
      const p = geometry.getPointAtLength((total * i) / 200);
      const inside = p.x > letters.x && p.x < letters.right && p.y > letters.y && p.y < letters.bottom;
      expect(inside, `slur crosses the dynamic at ${p.x.toFixed(0)},${p.y.toFixed(0)}`).toBe(false);
    }
  }
  host.remove();
});

test("a dynamic at the start of a hairpin moves onto the hairpin's line when a slur under the later notes pushes the hairpin lower", () => {
  const notes = [45, 45, 45, 45, 40, 45, 45, 40].map((p, i) => note(p, i));
  const slur = { mark: "slur", from: notes[4].id, to: notes[7].id, data: {} };
  const hairpin = { mark: "hairpin", from: notes[0].id, to: notes[7].id, data: { direction: "crescendo" } };
  const alone = draw([...notes, note(72, 0, 8)], [hairpin], { [notes[0].id]: "p" });
  const { host } = draw([...notes, note(72, 0, 8)], [slur, hairpin], { [notes[0].id]: "p" });
  const middle = (h: HTMLElement) => {
    const wide = [...h.querySelectorAll("path")].map(box).filter((b) => b.width > 600 && b.height < 14 && b.height > 4);
    expect(wide.length).toBeGreaterThan(0);
    return wide[0].y + wide[0].height / 2;
  };
  const text = box([...host.querySelectorAll("text")].find((t) => t.textContent === "p")!);
  // the slur is what pushes the hairpin down: without it the line stands higher
  expect(middle(host)).toBeGreaterThan(middle(alone.host) + 3);
  // and the dynamic followed it, so the hairpin's line still runs through the letters
  expect(middle(host)).toBeGreaterThan(text.y);
  expect(middle(host)).toBeLessThan(text.y + text.height);
  host.remove();
  alone.host.remove();
});
