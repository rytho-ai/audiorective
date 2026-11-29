/** A MIDI clip's playback messages placed on the arrangement's beat axis, and the MPE form of notes with detune or expression. Pure: no AudioContext. */
import { mpeNoteVoice, createMpeState, type HitExpression } from "@audiorective/midi";
import type { MidiClip } from "./model";
import type { TempoMap } from "./tempo-map";

/** One playback message at an arrangement beat. */
export type TimedEvent = Readonly<{
  /** Arrangement beats (quarter notes from the song's start). */
  beat: number;
  /** MIDI wire bytes. */
  data: Uint8Array;
  /** The note a note-on or note-off belongs to. */
  noteId?: string;
  /** True on the messages that set an MPE channel's bend range: a run that starts after a channel's first use sends them again. */
  mpeSetup?: true;
  /** On the note-on of a note with detune or expression: its cents and curves, times in seconds from the note's start. */
  expressive?: Readonly<{ detune: number; expression?: HitExpression }>;
}>;

/**
 * `clip.playbackEvents()` on the arrangement beat axis. A beats clip's events lie `clip.time + beat` beats in; a seconds clip's lie `clip.time + beat` seconds in,
 * converted through the tempo map, so the clip stays at its seconds while the tempo changes. Curves of a beats clip are converted to seconds at the tempo of the note.
 */
export function clipTimedEvents(clip: MidiClip, tempo: TempoMap): readonly TimedEvent[] {
  const inBeats = clip.timeBase === "beats";
  return clip.playbackEvents().map((event) => {
    const position = clip.time + event.beat;
    const beat = inBeats ? position : tempo.secondsToBeat(position);
    const base = { beat, data: event.data, ...(event.noteId ? { noteId: event.noteId } : {}) };
    if (!event.expressive) return base;
    const origin = inBeats ? tempo.beatToSeconds(position) : position;
    const seconds = (points: NonNullable<typeof event.expressive.expression>["pitch"]) =>
      points?.map((point) => ({ time: inBeats ? tempo.beatToSeconds(position + point.time) - origin : point.time, value: point.value }));
    const pitch = seconds(event.expressive.expression?.pitch),
      gain = seconds(event.expressive.expression?.gain);
    return { ...base, expressive: { detune: event.expressive.detune, expression: { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}) } } };
  });
}

/** A track's events with each expressive note sent as MPE on its own channel (2-16): the bend-range setup, a bend for its cents, the note-on, the bends along its pitch curve, and its note-off on that channel. */
export function mpeTimedEvents(events: readonly TimedEvent[], tempo: TempoMap): readonly TimedEvent[] {
  if (!events.some((event) => event.expressive)) return events;
  const offs = new Map<string, number>();
  for (const event of events) {
    const status = event.data[0] & 0xf0;
    if (event.noteId && (status === 0x80 || (status === 0x90 && event.data[2] === 0))) offs.set(event.noteId, event.beat);
  }
  // Notes are given channels in the order they start.
  const ordered = events.map((event, index) => ({ event, index })).sort((a, b) => a.event.beat - b.event.beat || a.index - b.index);
  const state = createMpeState();
  const channels = new Map<string, number>();
  const made = new Map<number, TimedEvent[]>();
  for (const { event, index } of ordered) {
    if (!event.expressive || !event.noteId) continue;
    const on = tempo.beatToSeconds(event.beat);
    const off = tempo.beatToSeconds(offs.get(event.noteId) ?? event.beat);
    const voice = mpeNoteVoice(state, {
      pitch: event.data[1],
      velocity: event.data[2],
      start: on,
      end: off,
      detune: event.expressive.detune,
      expression: event.expressive.expression,
    });
    channels.set(event.noteId, voice.channel);
    made.set(
      index,
      voice.messages.map((message) => ({
        beat: message.time === on ? event.beat : tempo.secondsToBeat(message.time),
        data: message.data,
        ...(message.kind === "setup" ? { mpeSetup: true as const } : {}),
      })),
    );
  }
  const out: TimedEvent[] = [];
  events.forEach((event, index) => {
    const replaced = made.get(index);
    if (replaced) return void out.push(...replaced);
    const channel = event.noteId ? channels.get(event.noteId) : undefined;
    const status = event.data[0] & 0xf0;
    if (channel !== undefined && (status === 0x80 || status === 0x90)) out.push({ ...event, data: Uint8Array.of(0x80 | channel, event.data[1], 0) });
    else out.push(event);
  });
  return out
    .map((event, index) => ({ event, index }))
    .sort((a, b) => a.event.beat - b.event.beat || a.index - b.index)
    .map(({ event }) => event);
}
