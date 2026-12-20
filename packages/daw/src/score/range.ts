/** Rewriting a beat range of a part in place, so the marks of notes that stay keep their notes. */
import { defineOperation, type Project } from "../project";
import {
  fitToDuration,
  INSTRUMENTS,
  layerClip,
  onStaff,
  parseSpelledName,
  pitchOfName,
  planRange,
  resolveSpelling,
  spellingFits,
  voicesOnStaff,
  type Spelling,
  type Voice,
  type WantedNote,
} from "@audiorective/score";
import { layersExt, marksExt, spellingExt, voicesExt } from "./extensions";
import { midiClip, readParts, type MidiProjectClip } from "./parts";
import { syncScore, vibratoOf, type ScoreEnv } from "./sync";
import type { ScoreOperationOptions } from "./options";

/** A note to write: `pitch` is a MIDI note number, or `name` is a written name with its octave (`"Cb6"`) that sets the pitch and how the note is written. */
export type WrittenNote = Omit<WantedNote, "pitch"> & {
  /** MIDI note number (sounding); give this or `name`. */
  pitch?: number;
  /** The note as written on its staff, such as `"Cb6"`, `"F#4"` or `"Bb3"`; for a transposing part the written pitch, so the sounding pitch is the name minus the transposition. */
  name?: string;
  /** The voice of its staff the note is written in: 1 (stems up), 2 (stems down, such as a held bass under moving notes) or null to go back to the automatic voice. Absent leaves a note that stays as it is. */
  voice?: Voice | null;
};

/** Which part of the range a write replaces: one voice of one staff. Absent: every note that starts in the range, in every voice. */
export type WriteScope = {
  /** Replace only the notes of this voice (explicit voice, else the automatic rule, read on the notes as they are before the write). */
  voice?: Voice;
  /** The staff of a two-staff part (piano: 0 = upper / right hand, 1 = lower / left hand). Required with `voice` on such a part. */
  staff?: 0 | 1;
};

/** What `score.writeRange` answers. */
export type WriteRangeResult = {
  /** Notes that stay the same notes (their marks stay attached), changed or not. */
  kept: number;
  /** Notes added. */
  added: number;
  /** Notes removed (their marks go with them). */
  removed: number;
  /** The IDs of the notes that were changed or added. */
  touched: string[];
};

/** Store the written names the caller gave and drop a stored choice that no longer fits a note whose pitch changed. */
function settleSpelling(
  project: Project,
  clip: MidiProjectClip,
  wanted: readonly WantedNote[],
  choices: ReadonlyMap<WantedNote, Spelling | undefined>,
  shift: number,
) {
  const stored = project.extension(spellingExt).value;
  const next = { ...stored };
  for (const w of wanted) {
    const n = clip.midi.notes.value.find((x) => x.pitch === w.pitch && Math.abs(x.start - w.start) < 1e-3);
    if (!n) continue;
    const choice = choices.get(w);
    if (choice) next[n.id] = choice;
    else if (next[n.id] && !spellingFits(n.pitch + shift, next[n.id])) delete next[n.id];
  }
  if (Object.keys(next).length !== Object.keys(stored).length || Object.keys(next).some((k) => next[k] !== stored[k]))
    project.extension(spellingExt).set(next);
}

/** Store the voices the caller gave (null clears one); a note whose caller said nothing keeps what it has. */
function settleVoices(project: Project, clip: MidiProjectClip, wanted: readonly WantedNote[], choices: ReadonlyMap<WantedNote, Voice | null>) {
  if (!choices.size) return;
  const next = { ...project.extension(voicesExt).value };
  for (const w of wanted) {
    if (!choices.has(w)) continue;
    const n = clip.midi.notes.value.find((x) => x.pitch === w.pitch && Math.abs(x.start - w.start) < 1e-3);
    if (!n) continue;
    const choice = choices.get(w);
    if (choice) next[n.id] = choice;
    else delete next[n.id];
  }
  project.extension(voicesExt).set(next);
}

/** Give the notes just written an explicit voice where the automatic rule, read on the staff as it is now, would put them in the other one. */
function pinVoice(project: Project, clip: MidiProjectClip, ids: readonly string[], voice: Voice, inScope: (pitch: number) => boolean) {
  let next = { ...project.extension(voicesExt).value };
  let changed = false;
  // Pinning one note can move the automatic voice of another, so look again until nothing more needs pinning.
  for (let round = 0; round < ids.length + 1; round++) {
    const resolved = voicesOnStaff(clip.midi.notes.value, (n) => inScope(n.pitch), next);
    const off = ids.filter((id) => (resolved.get(id) ?? 1) !== voice);
    if (!off.length) break;
    for (const id of off) next[id] = voice;
    changed = true;
  }
  if (changed) project.extension(voicesExt).set(next);
}

/**
 * Call inside `project.edit` or an operation. Notes that stay are changed where they are; only notes that are
 * really gone leave, and their marks and curve records go in the same sweep. Curves are layered again afterwards.
 * With `scope.voice` only the notes of that voice (and `scope.staff`) are replaced and the other voice stays; without it every voice of the range is replaced.
 */
export function writeRange(
  project: Project,
  clip: MidiProjectClip,
  from: number,
  to: number,
  asked: readonly WrittenNote[],
  env: ScoreEnv,
  scope: WriteScope = {},
): WriteRangeResult {
  const instrument = readParts(project).find((p) => p.clipId === clip.id)?.instrument ?? "piano";
  const shift = INSTRUMENTS[instrument].transpose;
  const { voice: scopeVoice, staff: scopeStaff } = scope;
  if (scopeVoice !== undefined && scopeVoice !== 1 && scopeVoice !== 2)
    throw new RangeError(
      `"voice" must be 1 (stems up) or 2 (stems down), not ${JSON.stringify(scopeVoice)}; leave it out to replace every voice of the range.`,
    );
  if (scopeStaff !== undefined && scopeStaff !== 0 && scopeStaff !== 1)
    throw new RangeError(`"staff" must be 0 (upper) or 1 (lower), not ${JSON.stringify(scopeStaff)}.`);
  if (scopeStaff !== undefined && !INSTRUMENTS[instrument].split)
    throw new RangeError(`"staff" is for a part with two staves of notes (a piano); this part ("${instrument}") has one: leave "staff" out.`);
  if (scopeVoice !== undefined && INSTRUMENTS[instrument].kit)
    throw new RangeError('A drum part has voices of its own (hands up, feet down); leave out "voice".');
  if (scopeVoice !== undefined && INSTRUMENTS[instrument].split && scopeStaff === undefined)
    throw new RangeError(
      `This part has two staves, so a voice needs the staff it is on: "staff": 0 (upper, the right hand) or "staff": 1 (lower, the left hand). Example: { "voice": ${scopeVoice}, "staff": 0 }.`,
    );
  const inScope = (pitch: number) => scopeStaff === undefined || onStaff(instrument, scopeStaff, pitch);
  const choices = new Map<WantedNote, Spelling | undefined>();
  const voiceChoices = new Map<WantedNote, Voice | null>();
  const wanted = asked.map((a): WantedNote => {
    if (a.voice !== undefined && a.voice !== null && a.voice !== 1 && a.voice !== 2)
      throw new RangeError(
        `A note's voice must be 1, 2 or null, not ${JSON.stringify(a.voice)}; example: { "pitch": 36, "start": 0, "duration": 4, "voice": 2 }.`,
      );
    const { voice, ...plain } = a;
    if (scopeVoice !== undefined && voice !== undefined && voice !== scopeVoice)
      throw new RangeError(
        `The range is written in voice ${scopeVoice}, so a note's "voice" must be ${scopeVoice} or left out, not ${JSON.stringify(voice)}; write the other voice in its own call.`,
      );
    const note = wantedOf(plain);
    if (!inScope(note.pitch))
      throw new RangeError(
        `Note pitch ${note.pitch} is not on staff ${scopeStaff} (${scopeStaff === 0 ? "middle C and above" : "below middle C"}); write each staff in its own call.`,
      );
    if (voice !== undefined) voiceChoices.set(note, voice);
    return note;
  });
  function wantedOf(a: Omit<WrittenNote, "voice">): WantedNote {
    if (a.name === undefined) {
      if (a.pitch === undefined)
        throw new RangeError('A note needs "pitch" (MIDI number) or "name" (such as "Cb6"); example: { "name": "Cb6", "start": 0, "duration": 1 }.');
      return a as WantedNote;
    }
    const written = pitchOfName(a.name);
    if (written === undefined || !parseSpelledName(a.name))
      throw new RangeError(
        `"${a.name}" is not a written note name. Use a letter, an optional # / ## / b / bb and the octave, such as "Cb6", "F#4" or "Bb3".`,
      );
    const pitch = written - shift;
    if (a.pitch !== undefined && a.pitch !== pitch)
      throw new RangeError(
        `Note "${a.name}" is MIDI pitch ${pitch}${shift ? " sounding" : ""}, but pitch ${a.pitch} was also given; give one of them, or the pitch that matches.`,
      );
    const note: WantedNote = { pitch, start: a.start, duration: a.duration, ...(a.velocity !== undefined ? { velocity: a.velocity } : {}) };
    choices.set(note, resolveSpelling(written, a.name));
    return note;
  }
  // A note whose velocity score scaled is compared by the velocity its author gave (the base), so an agent that
  // writes the same velocity again does not count as changing it; a different one does and wins.
  if (voiceChoices.size && INSTRUMENTS[instrument].kit)
    throw new RangeError('A drum part has voices of its own (hands up, feet down); leave out "voice".');
  const layers = project.extension(layersExt).value;
  const scaled = new Map<string, { base: number; current: number }>();
  for (const n of clip.midi.notes.value) {
    const v = layers[n.id]?.clipId === clip.id ? layers[n.id].velocity : undefined;
    if (v && n.velocity === v.wrote) scaled.set(n.id, { base: v.base, current: v.wrote });
  }
  // A scoped write replaces only the notes of its staff and voice as they are before the write; the others are not offered to the plan, so they stay.
  const voiceBefore =
    scopeVoice !== undefined ? voicesOnStaff(clip.midi.notes.value, (n) => inScope(n.pitch), project.extension(voicesExt).value) : undefined;
  const replaceable = clip.midi.notes.value.filter(
    (n) => inScope(n.pitch) && (voiceBefore === undefined || (voiceBefore.get(n.id) ?? 1) === scopeVoice),
  );
  const planned = planRange(
    replaceable.map((n) => ({ ...n, velocity: scaled.get(n.id)?.base ?? n.velocity })),
    from,
    to,
    wanted,
  );
  const plan = {
    ...planned,
    keep: planned.keep.map((k) => (scaled.has(k.id) && k.velocity === scaled.get(k.id)!.base ? { ...k, velocity: scaled.get(k.id)!.current } : k)),
  };
  const changes = new Map(plan.keep.filter((k) => k.changed).map((k) => [k.id, k]));
  const before = new Set(clip.midi.notes.value.map((n) => n.id));
  // A curve may not outlast its note. Work out the curves of the changed notes as they will be, so a shortened
  // note gets its marks' curve for the new length instead of a cut one that score would then see as someone else's.
  const vibrato = vibratoOf(project, clip);
  const layering = layerClip({
    clipId: clip.id,
    notes: clip.midi.notes.value.filter((n) => !plan.remove.includes(n.id)).map((n) => ({ ...n, ...changes.get(n.id) })),
    marks: project.extension(marksExt).value,
    registry: env.registry,
    layers: project.extension(layersExt).value,
    beatsPerSecond: env.beatsPerSecond,
    ...(vibrato ? { vibrato } : {}),
  });
  if (changes.size || plan.add.length || plan.remove.length)
    clip.midi.edit((draft) => {
      for (let i = draft.length - 1; i >= 0; i--) {
        const n = draft[i];
        if (plan.remove.includes(n.id!)) {
          draft.splice(i, 1);
          continue;
        }
        const w = changes.get(n.id!);
        if (!w) continue;
        n.pitch = w.pitch;
        n.duration = w.duration;
        if (w.velocity !== undefined) n.velocity = w.velocity;
        if (layering.velocities.has(n.id!)) n.velocity = layering.velocities.get(n.id!)!;
        const expression = layering.writes.has(n.id!) ? layering.writes.get(n.id!) : fitToDuration(n.expression, w.duration);
        if (expression) n.expression = expression;
        else delete n.expression;
      }
      for (const w of plan.add) draft.push({ pitch: w.pitch, start: w.start, duration: w.duration, velocity: w.velocity ?? 0.8 });
    });
  if (changes.size && layering.layers !== project.extension(layersExt).value) project.extension(layersExt).set({ ...layering.layers });
  syncScore(project, env, [clip]);
  settleSpelling(project, clip, wanted, choices, shift);
  settleVoices(project, clip, wanted, voiceChoices);
  const added = clip.midi.notes.value.filter((n) => !before.has(n.id)).map((n) => n.id);
  if (scopeVoice !== undefined) pinVoice(project, clip, [...plan.keep.map((k) => k.id), ...added], scopeVoice, inScope);
  return { kept: plan.keep.length, added: plan.add.length, removed: plan.remove.length, touched: [...changes.keys(), ...added] };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to rewrite a range of a part. One Undo step under the caller's author. */
export function writeRangeOperation(env: () => ScoreEnv, options: ScoreOperationOptions = {}) {
  return defineOperation<{ clipId: string; from: number; to: number; notes: WrittenNote[]; voice?: Voice; staff?: 0 | 1 }, WriteRangeResult>({
    name: "score.writeRange",
    description:
      'Replace the notes that start in a beat range of a part. WITHOUT "voice" it replaces them in EVERY voice of the staves: a held bass (voice 2) that starts in the range is removed unless it is listed again with "voice": 2. WITH "voice" (1 or 2) only the notes of that voice are replaced and the other voice is left as it is; when the range holds two voices, pass "voice". A two-staff part (piano) also needs "staff": 0 (upper) or 1 (lower) with "voice". Marks stay on notes that keep or re-pitch. Example, melody in voice 1 over a held bass in voice 2: { "clipId": "<clip>", "from": 0, "to": 4, "voice": 1, "notes": [{ "pitch": 72, "start": 0, "duration": 1 }, { "pitch": 74, "start": 1, "duration": 3 }] } keeps the bass. "name" (such as "Cb5") sets pitch and written spelling together; "pitch" is a MIDI number.',
    label: options.label ?? "Rewrite measures",
    example: {
      clipId: "clip2",
      from: 0,
      to: 4,
      notes: [
        { pitch: 60, start: 0, duration: 1 },
        { name: "Cb5", start: 1, duration: 3 },
      ],
    },
    input: {
      type: "object",
      properties: {
        clipId: { type: "string" },
        from: { type: "number", minimum: 0, description: "First beat of the range." },
        to: { type: "number", minimum: 0, description: "Beat the range ends at, exclusive." },
        voice: {
          enum: [1, 2],
          description:
            "Replace only the notes of this voice of the staff (1 stems up, 2 stems down) and leave the other voice alone. Omit to replace every voice of the range. The notes you write are written in this voice.",
        },
        staff: {
          enum: [0, 1],
          description: "For a piano (two staves): 0 = upper (right hand), 1 = lower (left hand). Needed with voice; limits the write to that staff.",
        },
        notes: {
          type: "array",
          description: "The notes the range should hold afterwards.",
          items: {
            type: "object",
            properties: {
              pitch: { type: "integer", minimum: 0, maximum: 127, description: "MIDI note number. Give this or name." },
              name: {
                type: "string",
                description: 'The written note with its octave, such as "Cb6" or "F#4"; sets the pitch and how it is written. Give this or pitch.',
              },
              start: { type: "number", minimum: 0 },
              duration: { type: "number", minimum: 0, description: "Length in beats, above 0." },
              velocity: { type: "number", minimum: 0, maximum: 1 },
              voice: {
                enum: [1, 2, null],
                description:
                  "The voice of the staff the note is written in: 1 stems up, 2 stems down (a held bass under moving notes is voice 2, written at its full length). Omit to keep it (new notes get the automatic voice); null clears it.",
              },
            },
            required: ["start", "duration"],
          },
        },
      },
      required: ["clipId", "from", "to", "notes"],
    },
    run(project, { clipId, from, to, notes, voice, staff }) {
      const clip = midiClip(project, clipId);
      if (!clip) throw new RangeError(`No MIDI clip "${clipId}".`);
      if (!(to > from)) throw new RangeError("The range is empty: to must be after from.");
      if (notes.some((n) => !(n.duration > 0) || n.start < from - 1e-9 || n.start >= to - 1e-9))
        throw new RangeError("Every note needs a duration above 0 and a start inside [from, to).");
      return writeRange(project, clip, from, to, notes, env(), {
        ...(voice !== undefined ? { voice } : {}),
        ...(staff !== undefined ? { staff } : {}),
      });
    },
  });
}
