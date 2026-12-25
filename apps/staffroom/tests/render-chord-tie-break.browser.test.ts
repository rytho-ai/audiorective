/** A chord held over the end of a system is tied into the next one: every note of it, at both ends. */
import { expect, test } from "vitest";
import { buildMeasureMap, type InstrumentId } from "@audiorective/score";
import { appRegistry } from "../src/app-marks";
import { renderScore } from "../src/render";

const MEASURES = 8;
/** Chords of `pitches`, each two bars long and starting in the middle of a bar, so every bar line has one tied over it. */
function draw(instrument: InstrumentId, pitches: readonly number[]) {
  const notes = Array.from({ length: MEASURES - 1 }, (_, m) =>
    pitches.map((pitch, i) => ({ id: `n${m}_${i}`, pitch, start: m * 4 + 2, duration: 4 })),
  ).flat();
  const host = document.createElement("div");
  document.body.append(host);
  const layout = renderScore(host, {
    parts: [{ clipId: "c", trackId: "t", instrument, notes }],
    map: buildMeasureMap([4, 4], [], MEASURES),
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
    paint: { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" },
  });
  return { layout, ties: host.querySelectorAll(".vf-stavetie path").length };
}

test.each([
  ["piano", [60, 64, 67]],
  ["drive", [53, 60, 65]],
  ["flute", [72]],
] as const)("a %s chord tied over a system break draws a tie for each note on both systems", (instrument, pitches) => {
  const { layout, ties } = draw(instrument, pitches);
  const breaks = layout.systems.length - 1;
  expect(breaks).toBeGreaterThan(0);
  // One tie a note over each bar line; over a system break it is drawn in two halves.
  expect(ties).toBe(pitches.length * (MEASURES - 1 + breaks));
});
