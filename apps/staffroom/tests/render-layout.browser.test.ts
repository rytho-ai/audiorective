/** The line breaks and the hairpin height of the real renderer, with busy measures. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { marksExt, measureMapOf, midiClip, readParts, setMark, syncScore } from "@audiorective/daw/score";
import { renderScore } from "../src/render";
import { createScore } from "../src/templates";

const paint = { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" };

/** A piano score of sixteenth notes in both hands: every measure is as busy as a measure gets. */
function busy() {
  const { project } = createScore("piano");
  const registry = appRegistry();
  const parts = readParts(project);
  const clip = midiClip(project, parts[0].clipId)!;
  const env = { registry, beatsPerSecond: 1 };
  project.edit("busy", () => {
    clip.midi.setNotes(Array.from({ length: 128 }, (_, i) => ({ pitch: i % 2 ? 76 : 55 + (i % 7), velocity: 0.8, start: i * 0.25, duration: 0.25 })));
    syncScore(project, env);
  });
  const draw = (width: number) => {
    const host = document.createElement("div");
    document.body.append(host);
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
      width,
      spelling: {},
      frets: {},
      marks: project.extension(marksExt).value,
      repeats: {},
      registry,
      key: 0,
      concert: false,
      selected: new Set(),
      agentNotes: new Set(),
      paint,
    });
    return { host, layout };
  };
  return { clip, project, env, parts, draw };
}

test("busy measures: a line holds two measures when two fit, one only when they do not", () => {
  const { draw } = busy();
  const wide = draw(1100);
  const sizes = wide.layout.systems.map((s) => s.last - s.first + 1);
  console.log("BUSY_WIDE " + JSON.stringify(sizes));
  expect(sizes.slice(0, -1).every((n) => n >= 2)).toBe(true);
  wide.host.remove();
  const narrow = draw(520);
  expect(narrow.layout.systems.every((s) => s.last === s.first)).toBe(true);
  narrow.host.remove();
});

test("a hairpin sits just below the staff of the notes it spans, never inside another staff", () => {
  const { clip, project, env, draw, parts } = busy();
  const before = draw(1100);
  const base = new Set([...before.host.querySelectorAll("path")].map((p) => p.getAttribute("d")));
  before.host.remove();
  const ids = clip.midi.notes.value.filter((n) => n.pitch >= 60 && n.start < 4).map((n) => n.id);
  project.edit(
    "mark",
    () => void setMark(project, [clip], env, { mark: "hairpin", range: { from: ids[0], to: ids[ids.length - 1] }, data: { direction: "crescendo" } }),
  );
  const after = draw(1100);
  // The staves may move apart to make room for the hairpin, so paths below it can be new too: the hairpin is the one path of two strokes.
  const added = [...after.host.querySelectorAll("path")].filter((p) => {
    const d = p.getAttribute("d") ?? "";
    return !base.has(d) && (d.match(/M/g) ?? []).length === 2 && (d.match(/L/g) ?? []).length === 2 && !/Z/i.test(d);
  });
  const ys = added.flatMap((p) => [...(p.getAttribute("d") ?? "").matchAll(/[ML]\s*[\d.-]+[ ,]([\d.-]+)/g)].map((m) => Number(m[1])));
  const treble = after.layout.staves.find((s) => s.part === 0 && s.staff === 0 && s.system === 0)!;
  const bass = after.layout.staves.find((s) => s.part === 0 && s.staff === 1 && s.system === 0)!;
  console.log("HAIRPIN " + JSON.stringify({ trebleBottom: treble.bottom, bassTop: bass.top, hairpinY: [Math.min(...ys), Math.max(...ys)] }));
  expect(ys.length).toBeGreaterThan(0);
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(treble.bottom - 2);
  expect(Math.max(...ys)).toBeLessThanOrEqual(bass.top);
  void parts;
  after.host.remove();
});
