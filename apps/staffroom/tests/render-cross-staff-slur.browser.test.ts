/** A piano slur from a note of one hand to a note of the other is drawn between the staves, and counts as ink there. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput } from "../src/render";
import { uniformMap, type MarksData, type SourceNote } from "@audiorective/score";

let id = 0;
const note = (pitch: number, start: number, duration = 1): SourceNote => ({ id: `x${id++}`, pitch, start, duration });
const box = (el: Element) => {
  const b = (el as unknown as SVGGraphicsElement).getBBox();
  return { x: b.x, y: b.y, width: b.width, height: b.height };
};

function draw(notes: SourceNote[], ranges: MarksData["ranges"], dynamics: Record<string, string> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts: [{ clipId: "c", trackId: "t", instrument: "piano", notes }],
    map: uniformMap([4, 4], 1),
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

const slurPaths = (host: HTMLElement) =>
  [...host.querySelectorAll("path")].filter((p) => (p.getAttribute("d") ?? "").includes("C") && box(p).width > 40);

test("a slur from a right-hand note to a left-hand note is drawn from one staff to the other", () => {
  const right = note(72, 0);
  const left = note(48, 2);
  const notes = [right, note(74, 1), left, note(50, 3)];
  const { host, layout } = draw(notes, [{ mark: "slur", from: right.id, to: left.id, data: {} }]);
  const upper = layout.staves.find((s) => s.staff === 0)!;
  const lower = layout.staves.find((s) => s.staff === 1)!;
  const slurs = slurPaths(host);
  expect(slurs.length).toBeGreaterThan(0);
  const b = box(slurs[0]);
  // it runs from the height of the upper staff's note to the lower staff's note
  expect(b.y).toBeLessThan(upper.bottom);
  expect(b.y + b.height).toBeGreaterThan(lower.top);
  // and ends at the left-hand note, not at the last right-hand note under it
  const heads = [...host.querySelectorAll("g.vf-stavenote")].map(box);
  const lowest = heads.reduce((a, h) => (h.y > a.y ? h : a));
  expect(b.x + b.width).toBeGreaterThan(lowest.x - 4);
  host.remove();
});

test("a dynamic between the staves keeps clear of a slur that crosses from one hand to the other", () => {
  const right = note(72, 0);
  const middle = note(74, 1);
  const left = note(48, 3);
  const { host } = draw([right, middle, note(50, 2), left], [{ mark: "slur", from: right.id, to: left.id, data: {} }], { [middle.id]: "mf" });
  const text = [...host.querySelectorAll("text")].find((t) => t.textContent === "mf")!;
  const full = box(text);
  const letters = { x: full.x, right: full.x + full.width, y: full.y + full.height * 0.15, bottom: full.y + full.height * 0.85 };
  const slurs = slurPaths(host);
  expect(slurs.length).toBeGreaterThan(0);
  for (const path of slurs) {
    const geometry = path as unknown as SVGGeometryElement;
    const total = geometry.getTotalLength();
    for (let i = 0; i <= 300; i++) {
      const p = geometry.getPointAtLength((total * i) / 300);
      expect(p.x > letters.x && p.x < letters.right && p.y > letters.y && p.y < letters.bottom, `slur crosses the dynamic at ${p.x},${p.y}`).toBe(
        false,
      );
    }
  }
  host.remove();
});
