/**
 * The score as text an agent can read: one line per measure per part, with musician-style tokens
 * (`F#4 q`, `C5 32`, chords `C4+E4+G4 h`, rests `r q`, `~` for a tie into the next piece, a `t` after the value for a triplet member), the marks on each note in
 * braces (their `describe` text) and the note IDs after `@`, so `score.setMark` can name them.
 * Pitches are sounding pitches, as the Project holds them.
 */
import { INSTRUMENTS, type InstrumentId } from "./instruments";
import { NATURAL_MIN_SECONDS } from "./vibrato";
import type { MarkInstance, MarkRegistry, MarksData } from "./marks";
import { instancesIn } from "./marks";
import { keyName, type KeyData } from "./key";
import { describeTempo, type TempoPoint } from "./tempo";
import type { RepeatMarks } from "./repeats";
import { describeRepeats } from "./repeat-edit";
import { meterText, type MeasureMap } from "./meter";
import { alterText, layoutStaff, spell, type SourceNote, type Spelling } from "./notation";
import { onStaff } from "./staff";
import { GM_DRUMS, layoutDrumStaff, readDrumStaff } from "./drums";

/** A part as `readScore` takes it: `notes` may carry a `voice` (see `SourceNote`). */
export type ReadPart = Readonly<{ clipId: string; instrument: InstrumentId; notes: readonly SourceNote[] }>;

const LETTERS = "CDEFGAB";
const VALUE: Record<string, string> = { w: "w", h: "h", q: "q", "8": "e", "16": "s", "32": "32", "64": "64" };

/** ASCII name of a pitch: `F#4`, `Bb3`, `Cb4`. */
export function asciiName(pitch: number, spelling?: Spelling, key = 0): string {
  const s = spell(pitch, spelling, key);
  return `${LETTERS[s.letter]}${alterText(s.alter)}${s.octave}`;
}

/** The score as text for an agent: one line per measure per part, with the marks on each note and the note IDs `score.setMark` takes. See the module comment for the tokens. */
export function readScore(input: {
  parts: readonly ReadPart[];
  /** The measures of the piece. */
  map: MeasureMap;
  /** The piece's key; pitches are spelled in it. */
  key?: KeyData;
  marks: MarksData;
  registry: MarkRegistry;
  spelling: Readonly<Record<string, Spelling>>;
  /** The tempo in project beats, the first at beat 0: listed in the header when given. */
  tempo?: readonly TempoPoint[];
  /** Repeat marks by measure (from 0): listed, with the order the measures play in and any problems, when there are some. */
  repeats?: RepeatMarks;
  /** The name to print for an instrument; default: its English name in `INSTRUMENTS`. An app passes its own language. */
  instrumentName?: (id: InstrumentId) => string;
  /** Only this part (by clip ID); every part when absent. */
  clipId?: string;
}): string {
  const { registry } = input;
  const key: KeyData = input.key ?? { fifths: 0 };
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
    `Score: ${input.map.measures.length} measures in ${meterText(input.map)}. Key ${keyName(key)} (${key.fifths === 0 ? "no accidentals" : `${Math.abs(key.fifths)} ${key.fifths > 0 ? "sharps" : "flats"}`}). Dynamics sound as ${mode ?? "velocity for steps, gain for a swell on one note"}.`,
  );
  if (input.tempo?.length) lines.push(describeTempo(input.map, input.tempo));
  const vibratoParts = [...new Set(input.parts.filter((p) => INSTRUMENTS[p.instrument].vibrato).map((p) => p.instrument))];
  lines.push(
    input.marks.settings.naturalVibrato === false
      ? "Natural vibrato is off for this song."
      : `Natural vibrato is on: a note sounding over ${NATURAL_MIN_SECONDS} s gets a gentle vibrato after a short delay${vibratoParts.length ? ` (here: ${vibratoParts.join(", ")}; clarinet, piano, guitars and bass guitar have none)` : ""}, unless the note has its own vibrato, bend or slide mark or a pitch curve of its own, which replaces it.`,
  );
  lines.push(
    'Tokens: pitch and value (w h q e s 32 64: whole, half, quarter, eighth, sixteenth, 32nd, 64th; "." dotted), "r" a rest, "+" a chord, "t" after the value a triplet member (three in the space of two: "e" is an eighth, "et" an eighth triplet worth a third of a beat; "qt" a quarter triplet worth two thirds of a beat; "32t" a 32nd triplet worth a twelfth of a beat), "~" a tie into the next piece, {marks}, @note IDs for score.setMark. A measure with notes in two voices on one staff is two lines, "m9 v1:" (stems up) and "m9 v2:" (stems down); a held note under moving notes is one note in v2 at its full length. Set a note\'s voice with score.setVoice or "voice" in score.writeRange.',
  );
  if (input.repeats) lines.push(...describeRepeats(input.repeats, input.map.measures.length));
  for (const p of parts)
    lines.push(`Part ${(input.instrumentName ?? ((id) => INSTRUMENTS[id].name))(p.instrument)} (${p.instrument}), clip ${p.clipId}`);
  const marksFor = (ids: readonly string[]) => [
    ...new Set(instances.flatMap((inst) => ids.filter((id) => id === inst.note || id === inst.to).map((id) => textOf(inst, id)))),
  ];
  if (parts.some((p) => INSTRUMENTS[p.instrument].kit))
    lines.push(
      `Drum parts name each hit by its kit piece, not a pitch: ${GM_DRUMS.map((d) => `${d.id} ${d.keys.join("/")} ${d.name.toLowerCase()}`).join(", ")} (id, MIDI keys, piece). Pieces struck together join with "+"; "up" is the hands (stems up), "down" the feet (stems down). A hit's length is not written: it runs to the next hit of its voice, so only starts matter. Write a drum part with score.writeRange (pitch = the MIDI key) or score.writeDrumPattern (one-line patterns).`,
    );
  for (const p of parts) {
    const inst = INSTRUMENTS[p.instrument];
    if (inst.kit) {
      const kit = layoutDrumStaff(p.notes, input.map);
      lines.push(...readDrumStaff(kit, { label: p.instrument, marks: marksFor }));
      const unknown = [...new Set(kit.problems.map((x) => x.key))];
      if (unknown.length)
        lines.push(`${p.instrument}: MIDI keys ${unknown.join(", ")} are not in the drum map (drawn on the middle line as "unknown").`);
      continue;
    }
    const staves = inst.split ? [0, 1] : [0];
    for (const staff of staves) {
      const label = inst.split ? `${p.instrument}-${staff === 0 ? "right" : "left"}` : p.instrument;
      const measures = layoutStaff(
        p.notes.filter((n) => onStaff(p.instrument, staff, n.pitch)),
        input.map,
        input.spelling,
        key.fifths,
      );
      measures.forEach((events, m) => {
        const token = (ev: (typeof events)[number]) => {
          const value = `${VALUE[ev.duration] ?? ev.duration}${".".repeat(ev.dots)}${ev.tuplet ? "t" : ""}`;
          if (ev.rest) return `r ${value}`;
          const names = ev.keys.map((k) => asciiName(k.pitch, input.spelling[k.noteId], key.fifths)).join("+");
          const ids = ev.keys.map((k) => k.noteId);
          const marks = ev.tiedFrom
            ? []
            : [...new Set(instances.flatMap((inst) => ids.filter((id) => id === inst.note || id === inst.to).map((id) => textOf(inst, id))))];
          return `${names} ${value}${ev.tieNext ? "~" : ""}${marks.length ? ` {${marks.join(", ")}}` : ""}${ev.tiedFrom ? "" : ` @${ids.join(",")}`}`;
        };
        // A measure written in two voices is two lines, `m9 v1:` and `m9 v2:`; a measure of one voice is one line as always.
        if (events.some((ev) => ev.voice))
          for (const voice of [1, 2])
            lines.push(
              `${label} m${m + 1} v${voice}: ${events
                .filter((ev) => ev.voice === voice)
                .map(token)
                .join(" | ")}`,
            );
        else lines.push(`${label} m${m + 1}: ${events.map(token).join(" | ")}`);
      });
    }
  }
  return lines.join("\n");
}
