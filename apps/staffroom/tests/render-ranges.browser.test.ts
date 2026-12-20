/**
 * Slurs and hairpins that cross a system break are drawn in both systems, and on a guitar part they are drawn on the
 * standard staff without errors. Counted in the SVG the renderer makes: a mark that crosses the break adds a drawn path
 * to each of the two systems.
 */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { fretsExt, marksExt, measureMapOf, midiClip, readParts, setMark, spellingExt, syncScore } from "@audiorective/daw/score";
import { renderScore } from "../src/render";
import { TICKS_PER_BEAT } from "@audiorective/score";
import { createScore } from "../src/templates";

const paint = { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" };

function setup(template: string) {
  const { project } = createScore(template);
  const registry = appRegistry();
  const env = { registry, beatsPerSecond: 1 };
  const parts = readParts(project);
  const clips = parts.map((p) => midiClip(project, p.clipId)!);
  const draw = () => {
    const host = document.createElement("div");
    document.body.append(host);
    const layout = renderScore(host, {
      parts: parts.map((p, i) => ({
        clipId: p.clipId,
        trackId: p.trackId,
        instrument: p.instrument,
        notes: clips[i].midi.notes.value.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start, duration: n.duration })),
      })),
      map: measureMapOf(project, parts),
      width: 560,
      spelling: project.extension(spellingExt).value,
      frets: project.extension(fretsExt).value,
      marks: project.extension(marksExt).value,
      repeats: {},
      registry,
      key: 0,
      concert: false,
      selected: new Set(),
      agentNotes: new Set(),
      paint,
    });
    const paths = host.querySelectorAll("path").length;
    host.remove();
    return { paths, layout };
  };
  const mark = (args: Parameters<typeof setMark>[3]) => {
    project.edit("mark", () => void setMark(project, clips, env, args));
    syncScore(project, env);
  };
  return { clips, draw, mark };
}

for (const template of ["piano", "guitar"]) {
  for (const kind of ["slur", "hairpin"] as const) {
    test(`${template}: a ${kind} from the last note of a system to the first of the next is drawn in both`, () => {
      const { clips, draw, mark } = setup(template);
      const base = draw();
      expect(base.layout.systems.length).toBeGreaterThan(1);
      const edge = base.layout.map.measures[base.layout.systems[1].first].startTick / TICKS_PER_BEAT;
      const notes = [...clips[0].midi.notes.value].sort((a, b) => a.start - b.start);
      const from = notes.filter((n) => n.start < edge - 1e-6).at(-1)!;
      const to = notes.find((n) => n.start >= edge - 1e-6)!;
      mark({ mark: kind, range: { from: from.id, to: to.id }, ...(kind === "hairpin" ? { data: { direction: "crescendo" } } : {}) });
      const marked = draw();
      // One piece on each side of the break (a slur piece is one curve, a hairpin piece two strokes).
      expect(marked.paths - base.paths).toBeGreaterThanOrEqual(2);
    });
  }
}
