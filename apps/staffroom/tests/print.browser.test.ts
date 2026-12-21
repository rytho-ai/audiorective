/** The score drawn for paper by the real renderer: plain ink only, and systems that tile the page cut. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { marksExt, measureMapOf, midiClip, readParts } from "@audiorective/daw/score";
import { PRINT_PAINT, PRINT_WIDTH, paginate, roomPx } from "../src/print";
import { renderScore } from "../src/render";
import { createScore } from "../src/templates";

test("printed with the print paint and nothing selected, every colour in the drawing is black", () => {
  const { project } = createScore("piano");
  const registry = appRegistry();
  const parts = readParts(project);
  const clip = midiClip(project, parts[0].clipId)!;
  const ids = clip.midi.notes.value.map((n) => n.id);
  const host = document.createElement("div");
  document.body.append(host);
  // Selected and agent notes are named on purpose: the print input is what keeps them out, by passing none (see export/pages.ts), and the
  // paint alone must already hold no editor colour.
  const layout = renderScore(host, {
    parts: [
      {
        clipId: parts[0].clipId,
        trackId: parts[0].trackId,
        instrument: parts[0].instrument,
        notes: clip.midi.notes.value.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start, duration: n.duration })),
      },
    ],
    map: measureMapOf(project, parts),
    width: PRINT_WIDTH,
    spelling: {},
    frets: {},
    marks: project.extension(marksExt).value,
    repeats: {},
    registry,
    key: 0,
    concert: false,
    selected: new Set(ids),
    agentNotes: new Set(ids),
    paint: PRINT_PAINT,
  });
  const colours = new Set<string>();
  host.querySelectorAll("*").forEach((el) => {
    for (const attr of ["fill", "stroke"]) {
      const v = el.getAttribute(attr);
      if (v && v !== "none") colours.add(v.toLowerCase());
    }
  });
  expect([...colours].filter((c) => !["#000000", "#000", "black"].includes(c))).toEqual([]);
  // the systems' slots tile the drawing from top to bottom, so a page can be cut between any two
  layout.systems.forEach((s, i) => {
    expect(s.slotTop).toBeLessThan(s.slotBottom);
    expect(s.slotTop).toBe(i === 0 ? 0 : layout.systems[i - 1].slotBottom);
  });
  expect(layout.systems.at(-1)!.slotBottom).toBe(layout.height);
  const pages = paginate(layout.systems, roomPx(14), roomPx());
  expect(pages.flatMap((p) => Array.from({ length: p.last - p.first + 1 }, (_, k) => p.first + k))).toEqual(layout.systems.map((_, i) => i));
  host.remove();
});
