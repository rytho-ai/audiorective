/** Pure projection of an edited MIDI take into ordered, take-relative playback messages. */
import { noteProblem, type MidiData, type NoteExpression } from "./midi-data";

/** A message captured with a take: a beat from the take's start, MIDI bytes and, for a note message, the note it belongs to. */
export type MidiPlaybackSourceEvent = Readonly<{
  /** Source event position in quarter-note beats. */
  beat: number;
  /** Raw MIDI message bytes; wire velocity is converted at the playback boundary. */
  data: Uint8Array;
  /** Optional stable note identity for pairing note-on and note-off events. */
  noteId?: string;
}>;
export type MidiPlaybackSource = Readonly<{
  /** Source messages in quarter-note beats; an empty list schedules no events. */
  events: readonly MidiPlaybackSourceEvent[];
}>;
export type MidiPlaybackEvent = Readonly<{
  /** Beats from the source start. */
  beat: number;
  /** MIDI bytes. A caller sending to an external device may use these directly. */
  data: Uint8Array;
  /** Stable voice identity for matched notes; absent for retained control messages. */
  noteId?: string;
  /** On a note-on of a note with `detune` or `expression`: the cents and curves, in the note's own beats. Absent for a plain note and for every other message. */
  expressive?: Readonly<{
    /** Cents added to the pitch for the whole note; 0 when only curves are set. */
    detune: number;
    /** The note's curves, times in beats from the note-on. */
    expression?: NoteExpression;
  }>;
}>;

type RankedEvent = MidiPlaybackEvent & { order: number };
/** Rounding below source precision removes round-off at ties. */
const playbackBeat = (beat: number) => Math.round(beat * 1e9) / 1e9;
const velocityByte = (velocity: number) => Math.max(1, Math.min(127, Math.round(velocity * 127)));

function isNoteMessage(data: Uint8Array): boolean {
  if (data.length < 3 || data[0] < 0x80 || data[0] >= 0xf0) return false;
  const kind = data[0] & 0xf0;
  return kind === 0x80 || kind === 0x90;
}

/**
 * Use the current note snapshot for note bytes/beats and the recorded take for other messages (velocity 0..1 becomes a 1-127 data byte).
 * Original same-time order follows the source event array; newly inserted note endpoints follow it.
 * This does not schedule audio, apply pedal semantics, or place a clip on a transport.
 * `source.events` holds only the non-note messages of a take, so a control message recorded at the same instant as a note release comes first. A source event that is a note-on must carry a `noteId`.
 * Recompile after an edit and do not replay the raw events beside the result. Playing notes through `MidiClip` needs no compile step; use this only when controllers must follow edited notes.
 */
export function compileMidiPlaybackEvents(source: MidiPlaybackSource, sequence: MidiData): readonly MidiPlaybackEvent[] {
  if (!Number.isFinite(sequence.duration) || sequence.duration < 0)
    throw new RangeError("MIDI playback needs finite, non-negative times and valid MIDI notes.");

  const ranks = new Map<string, { on?: number; off?: number }>();
  const result: RankedEvent[] = [];
  source.events.forEach((event, order) => {
    if (!Number.isFinite(event.beat) || event.beat < 0) throw new RangeError("MIDI playback needs finite, non-negative times and valid MIDI notes.");
    if (isNoteMessage(event.data)) {
      if ((event.data[0] & 0xf0) === 0x90 && event.data[2] > 0 && !event.noteId)
        throw new Error("MIDI playback needs note IDs on recorded note-ons.");
      if (event.noteId) {
        const rank = ranks.get(event.noteId) ?? {};
        if ((event.data[0] & 0xf0) === 0x90 && event.data[2] > 0) rank.on = order;
        else rank.off = order;
        ranks.set(event.noteId, rank);
      }
      return; // The current sequence is the sole source of notes, including deletes and edits.
    }
    result.push({ beat: playbackBeat(event.beat), data: new Uint8Array(event.data), order });
  });

  const ids = new Set<string>();
  sequence.notes.forEach((note, index) => {
    if (noteProblem(note) || note.start + note.duration > sequence.duration + 1e-9 || ids.has(note.id))
      throw new RangeError("MIDI playback needs finite, non-negative times and valid MIDI notes.");
    ids.add(note.id);
    if (note.duration === 0 || note.velocity === 0) return;
    const rank = ranks.get(note.id);
    result.push({
      beat: playbackBeat(note.start),
      data: new Uint8Array([0x90 | note.channel, note.pitch, velocityByte(note.velocity)]),
      noteId: note.id,
      ...(note.detune || note.expression
        ? { expressive: Object.freeze({ detune: note.detune ?? 0, ...(note.expression ? { expression: note.expression } : {}) }) }
        : {}),
      order: rank?.on ?? source.events.length + index * 2,
    });
    result.push({
      beat: playbackBeat(note.start + note.duration),
      data: new Uint8Array([0x80 | note.channel, note.pitch, 0]),
      noteId: note.id,
      order: rank?.off ?? source.events.length + index * 2 + 1,
    });
  });

  result.sort((a, b) => a.beat - b.beat || a.order - b.order);
  return Object.freeze(result.map(({ order: _order, ...event }) => Object.freeze(event)));
}
