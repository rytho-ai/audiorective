/** The agent-facing operation for guitar technique marks; the curves they sound as come from `syncScore`. */
import { defineOperation, type Project } from "@audiorective/daw/project";
import type { Technique } from "../score/technique";
import { techniquesExt } from "./extensions";
import type { MidiProjectClip } from "./parts";
import { syncScore } from "./sync";

/**
 * The operation agents call (through MCP `run_operation` or `project.operations.call`) to mark guitar notes.
 * An empty `technique` clears the marks. One Undo step under the caller's author.
 */
export function techniqueOperation(clipsOf: (project: Project) => MidiProjectClip[], beatsPerSecond: () => number) {
  return defineOperation<{ noteIds: string[]; technique: Technique }, { marked: number }>({
    name: "score.setTechniques",
    description:
      "Set guitar technique marks (bend 1 or 2 half-tones, slide or legato into the next note, palm mute, vibrato) on notes by ID; an empty object clears them.",
    label: "技巧記號",
    input: {
      type: "object",
      properties: {
        noteIds: { type: "array", items: { type: "string" } },
        technique: {
          type: "object",
          description: "Marks to set; an empty object clears them.",
          properties: {
            bend: { type: "integer", minimum: 1, maximum: 2 },
            slide: { type: "boolean" },
            legato: { type: "boolean" },
            pm: { type: "boolean" },
            vibrato: { type: "boolean" },
          },
        },
      },
      required: ["noteIds", "technique"],
    },
    run(project, { noteIds, technique }) {
      const ext = project.extension(techniquesExt);
      ext.update((d) => {
        for (const id of noteIds) {
          if (technique && Object.keys(technique).length) d[id] = { ...technique };
          else delete d[id];
        }
      });
      syncScore(
        project,
        beatsPerSecond(),
        clipsOf(project).filter((clip) => clip.midi.notes.value.some((n) => noteIds.includes(n.id))),
      );
      return { marked: noteIds.length };
    },
  });
}
