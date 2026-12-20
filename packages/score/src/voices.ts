/**
 * Voices: which of the two voices of a staff each note is written in. Pure functions, no audio and no VexFlow.
 *
 * A staff holds at most two voices, 1 (stems up) and 2 (stems down). Notes that start together and last the same
 * time are one chord and always share a voice. Two chords that sound at the same time but do not start and end together
 * cannot be written in one voice without cutting the longer one into tied pieces, so they go to different voices.
 */
import { TICKS_PER_BEAT } from "./meter";

/** The voice of a note on its staff: 1 writes stems up, 2 stems down. */
export type Voice = 1 | 2;

/** What the voice rule reads of a note: `voice` is the person's or agent's explicit choice, when there is one. */
export type VoiceNote = Readonly<{
  /** The note's ID. */
  id: string;
  /** MIDI note number. */
  pitch: number;
  /** Start in beats from the start of the piece. */
  start: number;
  /** Length in beats. */
  duration: number;
  /** The chosen voice, when there is one. */
  voice?: Voice;
}>;

/**
 * Two chords overlapping by less than this (a sixteenth, in ticks) are not "at the same time": a legato overlap
 * of a played-in note is cut at the next onset, as the layout always did, and does not call for a second voice.
 * Chord members whose lengths differ by less than this are one chord (and take the shortest length).
 */
export const OVERLAP = TICKS_PER_BEAT / 4;

type Unit = { start: number; end: number; ids: string[]; top: number; mid: number; fixed?: Voice };

/**
 * The voice of every note of one staff (by note ID).
 *
 * The rule, in order:
 * 1. A note with an explicit `voice` has it.
 * 2. The other notes form chords (same start, lengths within `OVERLAP`). They are placed from the earliest start, the higher
 *    chord first when two start together, each in the voice where it sounds with nothing else:
 *    a chord that overlaps another chord already in voice 1 goes to voice 2, and the other way round.
 * 3. A chord with both voices free that overlaps chords still to be placed goes to voice 2 when it lies below them
 *    (the held bass under moving notes) and to voice 1 otherwise; a chord that overlaps nothing goes to voice 1.
 * 4. A chord that overlaps something in both voices (three lines at once) goes to the voice where it overlaps less, then to
 *    the voice of the nearer pitch.
 * A note keeps its voice for its whole length, so one that crosses a bar line is the same voice in both pieces of its tie.
 * Staves that never overlap come out all in voice 1.
 */
export function assignVoices(notes: readonly VoiceNote[]): Map<string, Voice> {
  const out = new Map<string, Voice>();
  const ticks = notes.map((n) => ({ n, start: Math.round(n.start * TICKS_PER_BEAT), length: Math.max(1, Math.round(n.duration * TICKS_PER_BEAT)) }));
  const units: Unit[] = [];
  const add = (group: typeof ticks, fixed?: Voice) => {
    const sorted = [...group].sort((a, b) => a.length - b.length);
    let cluster: typeof ticks = [];
    const flush = () => {
      if (!cluster.length) return;
      const pitches = cluster.map((c) => c.n.pitch);
      units.push({
        start: cluster[0].start,
        end: cluster[0].start + cluster[0].length,
        ids: cluster.map((c) => c.n.id),
        top: Math.max(...pitches),
        mid: pitches.reduce((a, b) => a + b, 0) / pitches.length,
        ...(fixed ? { fixed } : {}),
      });
      cluster = [];
    };
    for (const t of sorted) {
      if (cluster.length && t.length - cluster[0].length > OVERLAP) flush();
      cluster.push(t);
    }
    flush();
  };
  const byKey = new Map<string, typeof ticks>();
  for (const t of ticks) {
    const k = `${t.start}:${t.n.voice ?? 0}`;
    byKey.set(k, [...(byKey.get(k) ?? []), t]);
  }
  for (const group of byKey.values()) add(group, group[0].n.voice);

  const overlap = (a: Unit, b: Unit) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  const touches = (a: Unit, b: Unit) => overlap(a, b) > OVERLAP;
  const voiceOf = new Map<Unit, Voice>();
  for (const u of units) if (u.fixed) voiceOf.set(u, u.fixed);
  const todo = units.filter((u) => !u.fixed).sort((a, b) => a.start - b.start || b.top - a.top);
  for (const u of todo) {
    const load = { 1: 0, 2: 0 };
    const near: Record<Voice, Unit[]> = { 1: [], 2: [] };
    for (const [other, v] of voiceOf)
      if (touches(u, other)) {
        load[v] += overlap(u, other);
        near[v].push(other);
      }
    let voice: Voice;
    if (load[1] === 0 && load[2] === 0) {
      const others = units.filter((o) => o !== u && touches(u, o));
      const mean = others.reduce((a, o) => a + o.mid, 0) / (others.length || 1);
      voice = others.length && u.mid < mean ? 2 : 1;
    } else if (load[1] === 0) voice = 1;
    else if (load[2] === 0) voice = 2;
    else if (load[1] !== load[2]) voice = load[1] < load[2] ? 1 : 2;
    else {
      const gap = (v: Voice) => Math.min(...near[v].map((o) => Math.abs(o.mid - u.mid)));
      voice = gap(2) < gap(1) ? 2 : 1;
    }
    voiceOf.set(u, voice);
  }
  for (const [u, v] of voiceOf) for (const id of u.ids) out.set(id, v);
  return out;
}
