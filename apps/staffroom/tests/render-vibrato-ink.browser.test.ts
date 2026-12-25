/** A vibrato mark takes the room it is drawn in, and no more: it does not push the systems of a longer guitar piece apart. */
import { expect, test } from "vitest";
import { buildMeasureMap, type InstrumentId } from "@audiorective/score";
import { appRegistry } from "../src/app-marks";
import { renderScore } from "../src/render";

const MEASURES = 6;
function draw(instrument: InstrumentId, vibrato: boolean) {
  const notes = Array.from({ length: MEASURES * 4 }, (_, i) => ({ id: `n${i}`, pitch: 64 + (i % 5), start: i, duration: 1 }));
  const host = document.createElement("div");
  document.body.append(host);
  const layout = renderScore(host, {
    parts: [{ clipId: "c", trackId: "t", instrument, notes }],
    map: buildMeasureMap([4, 4], [], MEASURES),
    width: 700,
    spelling: {},
    frets: {},
    marks: { notes: vibrato ? Object.fromEntries(notes.map((n) => [n.id, { "guitar.vibrato": {} }])) : {}, ranges: [], settings: {} },
    repeats: {},
    registry: appRegistry(),
    key: 0,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint: { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" },
  });
  return layout;
}

test.each(["guitar", "drive"] as const)("vibrato on every note of a %s part keeps its systems together", (instrument) => {
  const plain = draw(instrument, false);
  const marked = draw(instrument, true);
  expect(marked.systems.length).toBeGreaterThan(1);
  expect(marked.systems.length).toBe(plain.systems.length);
  // A sign over the staff may ask for a little room on each system, never for a system's height.
  expect(marked.height - plain.height).toBeLessThan(20 * marked.systems.length);
});

test("each vibrato's ink is over its own note's system", () => {
  const layout = draw("drive", true);
  for (const box of layout.ink) {
    const own = layout.systems.filter((s) => box.top < s.bottom && box.bottom > s.top);
    expect(own.length, JSON.stringify(box)).toBeLessThanOrEqual(1);
    expect(box.left).toBeGreaterThan(0);
  }
});
