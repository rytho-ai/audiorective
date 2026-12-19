/**
 * The score as text an agent can read: one line per measure per part, with musician-style tokens
 * (`F#4 q`, chords `C4+E4+G4 h`, rests `r q`, `~` for a tie into the next piece), the marks on each note in
 * braces (their `describe` text) and the note IDs after `@`, so `score.setMark` can name them.
 * Pitches are sounding pitches, as the Project holds them.
 */
import { INSTRUMENTS, type InstrumentId } from "./instruments";
import type { MarkInstance, MarkRegistry, MarksData } from "./marks";
import { instancesIn } from "./marks";
import { meterText, type MeasureMap } from "./meter";
import { layoutStaff, spell, type SourceNote, type Spelling } from "./notation";
import { onStaff } from "./staff";

export type ReadPart = Readonly<{ clipId: string; instrument: InstrumentId; notes: readonly SourceNote[] }>;

const LETTERS = "CDEFGAB";
const VALUE: Record<string, string> = { w: "w", h: "h", q: "q", "8": "e", "16": "s" };

/** ASCII name of a pitch: `F#4`, `Bb3`. */
export function asciiName(pitch: number, spelling?: Spelling): string {
  const s = spell(pitch, spelling);
  return `${LETTERS[s.letter]}${s.alter > 0 ? "#" : s.alter < 0 ? "b" : ""}${s.octave}`;
}

export function readScore(input: {
  parts: readonly ReadPart[];
  /** The measures of the piece. */
  map: MeasureMap;
  marks: MarksData;
  registry: MarkRegistry;
  spelling: Readonly<Record<string, Spelling>>;
  /** Only this part (by clip ID); every part when absent. */
  clipId?: string;
}): string {
  const { registry } = input;
  const parts = input.parts.filter((p) => !input.clipId || p.clipId === input.clipId);
  const all = new Set(input.parts.flatMap((p) => p.notes.map((n) => n.id)));
  const instances = instancesIn(input.marks, all);
  const textOf = (inst: MarkInstance, id: string): string => {
    const def = registry.get(inst.mark);
    const text = def ? def.describe(inst.data) : inst.mark;
    if (inst.to === undefined) return text;
    return id === inst.note ? `${text} begins` : `${text} ends`;
  };
  const lines: string[] = [];
  const mode = input.marks.settings.dynamicsMode;
  lines.push(
    `Score: ${input.map.measures.length} measures in ${meterText(input.map)}. Dynamics sound as ${mode ?? "velocity for steps, gain for a swell on one note"}.`,
  );
  lines.push(
    'Tokens: pitch and value (w h q e s, "." dotted), "r" a rest, "+" a chord, "~" a tie into the next piece, {marks}, @note IDs for score.setMark.',
  );
  for (const p of parts) lines.push(`Part ${INSTRUMENTS[p.instrument].name} (${p.instrument}), clip ${p.clipId}`);
  for (const p of parts) {
    const inst = INSTRUMENTS[p.instrument];
    const staves = inst.split ? [0, 1] : [0];
    for (const staff of staves) {
      const label = inst.split ? `${p.instrument}-${staff === 0 ? "right" : "left"}` : p.instrument;
      const measures = layoutStaff(
        p.notes.filter((n) => onStaff(p.instrument, staff, n.pitch)),
        input.map,
        input.spelling,
      );
      measures.forEach((events, m) => {
        const tokens = events.map((ev) => {
          const value = `${VALUE[ev.duration] ?? ev.duration}${".".repeat(ev.dots)}`;
          if (ev.rest) return `r ${value}`;
          const names = ev.keys.map((k) => asciiName(k.pitch, input.spelling[k.noteId])).join("+");
          const ids = ev.keys.map((k) => k.noteId);
          const marks = ev.tiedFrom
            ? []
            : [...new Set(instances.flatMap((inst) => ids.filter((id) => id === inst.note || id === inst.to).map((id) => textOf(inst, id))))];
          return `${names} ${value}${ev.tieNext ? "~" : ""}${marks.length ? ` {${marks.join(", ")}}` : ""}${ev.tiedFrom ? "" : ` @${ids.join(",")}`}`;
        });
        lines.push(`${label} m${m + 1}: ${tokens.join(" | ")}`);
      });
    }
  }
  return lines.join("\n");
}
