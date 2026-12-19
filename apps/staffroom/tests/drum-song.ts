/** The rock band with its drum part (one-bar groove, a crash on the first downbeat, a tom fill in bar 8) for the drum tests. */
import type { Project } from "@audiorective/daw/project";
import { partsExt, readParts, syncRoom } from "../src/binding";
import { DRUM_PATTERNS, parseDrumPattern } from "../src/score/drums";
import { createScore } from "../src/templates";

const BARS: ({ pattern: string; cell?: "16" } | string)[] = [
  "hh: .xxxxxxx | sd: ..x...x. | bd: x...x... | cr: x.......",
  ...Array.from({ length: 6 }, () => DRUM_PATTERNS.rock),
  {
    pattern:
      "hh: x.x.x.x......... | bd: x.......x....... | sd: ....x.x......... | ht: ........xxxx.... | hft: ............xx.. | lft: ..............xx",
    cell: "16",
  },
];

export function rockBand(): Project {
  const { project } = createScore("rock");
  if (readParts(project).some((p) => p.instrument === "drums")) return project;
  const notes = BARS.flatMap((bar, i) => {
    const { pattern, cell } = typeof bar === "string" ? { pattern: bar, cell: undefined } : bar;
    return parseDrumPattern(pattern, cell ? { cell } : {}).notes.map((n) => ({
      pitch: n.pitch,
      velocity: 0.8,
      start: i * 4 + n.start,
      duration: n.duration,
    }));
  });
  const track = project.addTrack("鼓組", "midi");
  project.addMidiClip(track.id, { notes, duration: 32 }, 0, { name: "鼓組" });
  project.extension(partsExt).update((d) => void (d[track.id] = "drums"));
  syncRoom(project);
  project.clearHistory();
  return project;
}
