/** MPE-style output for notes with `detune` or `expression`: each such note sounds on its own channel from a pool, with pitch bend for its cents. Pure; times are audio seconds. */
import type { HitExpression } from "./midi-data";

/** Semitones either side of centre that a channel's pitch bend spans once `mpeSetupMessages` has run. */
export const MPE_BEND_SEMITONES = 48;
/** The first zero-based channel of the pool (channel 2); channel 1 is for notes without `detune` or `expression`. */
export const MPE_FIRST_CHANNEL = 1;
/** The last zero-based channel of the pool (channel 16). */
export const MPE_LAST_CHANNEL = 15;
/** Seconds between the pitch-bend messages that follow a pitch curve. */
export const MPE_BEND_INTERVAL = 0.01;

const CENTRE = 8192;
/** The 14-bit pitch-bend value for `cents` from centre, within the ±48 semitone range. */
export function bendValue(cents: number): number {
  const range = MPE_BEND_SEMITONES * 100;
  return Math.max(0, Math.min(16383, Math.round(CENTRE + (Math.max(-range, Math.min(range, cents)) / range) * CENTRE)));
}
const bendMessage = (channel: number, value: number) => Uint8Array.of(0xe0 | channel, value & 0x7f, value >> 7);

/** The messages that set `channel`'s bend range to ±48 semitones by RPN 0 (and deselect the RPN afterwards). */
export function mpeSetupMessages(channel: number): Uint8Array[] {
  const status = 0xb0 | channel;
  return [
    Uint8Array.of(status, 101, 0),
    Uint8Array.of(status, 100, 0),
    Uint8Array.of(status, 6, MPE_BEND_SEMITONES),
    Uint8Array.of(status, 38, 0),
    Uint8Array.of(status, 101, 127),
    Uint8Array.of(status, 100, 127),
  ];
}

/** Which pool channels are in use and which have had their bend range set; one per instrument (`mpeState`). */
export type MpeState = {
  /** Per channel: when the note on it last ends. */
  readonly busyUntil: number[];
  /** Per channel: when the note on it started (older channels are reused first). */
  readonly lastOn: number[];
  /** Channels whose bend range has been sent. */
  readonly ready: Set<number>;
};
const states = new WeakMap<object, MpeState>();
/** A fresh pool state. */
export function createMpeState(): MpeState {
  return { busyUntil: new Array<number>(16).fill(-Infinity), lastOn: new Array<number>(16).fill(-Infinity), ready: new Set() };
}
/** The pool state that goes with `instrument`: every clip that plays into it shares one, so two clips never take the same channel. */
export function mpeState(instrument: object): MpeState {
  let state = states.get(instrument);
  if (!state) states.set(instrument, (state = createMpeState()));
  return state;
}

/** A note with detune or expression, in audio seconds. */
export type MpeNote = Readonly<{
  /** MIDI note number 0-127. */
  pitch: number;
  /** 1-127 velocity byte. */
  velocity: number;
  /** Absolute audio-context seconds of the note-on. */
  start: number;
  /** Absolute audio-context seconds of the note-off (at least `start`). */
  end: number;
  /** Cents added for the whole note. */
  detune: number;
  /** The note's curves, times in seconds from `on`; only `pitch` is sent to a device. */
  expression?: HitExpression;
}>;
/** One message of an MPE note, with the time to send it. */
export type MpeMessage = Readonly<{
  /** Audio-context seconds. */
  time: number;
  /** Wire bytes. */
  data: Uint8Array;
  /** What the message is: a bend-range `setup`, a `bend`, or the `on`. */
  kind: "setup" | "bend" | "on";
}>;
/** The channel a note was given and every message that starts it, in sending order (setup, first bend, note-on, then the bends that follow the pitch curve); the note-off is `noteOff`. */
export type MpeVoice = Readonly<{
  /** Zero-based channel, 1..15. */
  channel: number;
  /** Messages in order; times are not decreasing. */
  messages: readonly MpeMessage[];
  /** The note-off bytes for the channel. */
  noteOff: Uint8Array;
}>;

function allocate(state: MpeState, on: number, off: number): number {
  let free = -1;
  for (let channel = MPE_FIRST_CHANNEL; channel <= MPE_LAST_CHANNEL; channel++) {
    if (state.busyUntil[channel]! > on) continue;
    // Free channels first; among them, the one released longest ago, so a note's release tail is not bent by the next note.
    if (free < 0 || state.busyUntil[channel]! < state.busyUntil[free]!) free = channel;
  }
  if (free < 0) {
    // More notes than channels: the channel whose note started earliest is taken over.
    free = MPE_FIRST_CHANNEL;
    for (let channel = MPE_FIRST_CHANNEL; channel <= MPE_LAST_CHANNEL; channel++) if (state.lastOn[channel]! < state.lastOn[free]!) free = channel;
  }
  state.busyUntil[free] = off;
  state.lastOn[free] = on;
  return free;
}

/**
 * Gives `note` a channel from the pool 2-16 (the free one released longest ago; the oldest when all sound) and returns its messages: the bend-range setup (RPN 0, ±48 semitones) before the channel's first use,
 * a pitch bend for `detune` plus the pitch curve at the note's start, the note-on, and, along a pitch curve, a bend every 10 ms to the curve's last point. `note.expression.gain` is not sent.
 */
export function mpeNoteVoice(state: MpeState, note: MpeNote): MpeVoice {
  const channel = allocate(state, note.start, Math.max(note.end, note.start));
  const messages: MpeMessage[] = [];
  if (!state.ready.has(channel)) {
    state.ready.add(channel);
    for (const data of mpeSetupMessages(channel)) messages.push({ time: note.start, data, kind: "setup" });
  }
  const curve = note.expression?.pitch;
  const cents = (time: number): number => {
    if (!curve?.length) return note.detune;
    if (time <= curve[0]!.time) return note.detune + curve[0]!.value;
    for (let i = 1; i < curve.length; i++) {
      const a = curve[i - 1]!,
        b = curve[i]!;
      if (time <= b.time) return note.detune + a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time);
    }
    return note.detune + curve[curve.length - 1]!.value;
  };
  let last = bendValue(cents(0));
  messages.push({ time: note.start, data: bendMessage(channel, last), kind: "bend" });
  messages.push({ time: note.start, data: Uint8Array.of(0x90 | channel, note.pitch, note.velocity), kind: "on" });
  if (curve && curve.length > 1) {
    const end = Math.min(curve[curve.length - 1]!.time, Math.max(0, note.end - note.start));
    for (let k = 1; k * MPE_BEND_INTERVAL < end - 1e-9; k++) {
      const value = bendValue(cents(k * MPE_BEND_INTERVAL));
      if (value === last) continue;
      last = value;
      messages.push({ time: note.start + k * MPE_BEND_INTERVAL, data: bendMessage(channel, value), kind: "bend" });
    }
    const final = bendValue(cents(end));
    if (final !== last) messages.push({ time: note.start + end, data: bendMessage(channel, final), kind: "bend" });
  }
  return { channel, messages, noteOff: Uint8Array.of(0x80 | channel, note.pitch, 0) };
}

/** One message of a track's arrangement, placed on a beat axis. `mpeEvents` takes and returns these. */
export type MpeEvent = Readonly<{
  /** Beats on the caller's axis (for example quarter notes from the song's start). */
  beat: number;
  /** MIDI wire bytes. */
  data: Uint8Array;
  /** The note a note-on or note-off belongs to; a note-off is paired with its note-on by this id. */
  noteId?: string;
  /** True on the messages that set an MPE channel's bend range (RPN 0). A caller that starts playing mid-song sends these again for a channel already in use. */
  mpeSetup?: true;
  /** On the note-on of a note with detune or expression: its cents and curves, times in seconds from the note's start. */
  expressive?: Readonly<{
    /** Cents added for the whole note. */
    detune: number;
    /** The note's curves, times in seconds from the note's start; only `pitch` is sent. */
    expression?: HitExpression;
  }>;
}>;
/** The two-way mapping between a caller's beats and seconds that `mpeEvents` needs (a tempo map). */
export type MpeTiming = Readonly<{
  /** Seconds at a beat. */
  beatToSeconds(beat: number): number;
  /** The beat at a time in seconds; the inverse of `beatToSeconds`. */
  secondsToBeat(seconds: number): number;
}>;

/**
 * Turns `events`, one track's messages on a beat axis, into MPE output: each note-on that has `expressive` and a `noteId` is replaced by the messages that start it on its own channel from the pool 2-16
 * (the bend-range setup, a bend for `detune` plus the pitch curve's first value, the note-on, then a bend every 10 ms along the pitch curve), and the note-off of that `noteId` goes to the same channel.
 * Channels are allocated across all of `events` in the order the notes start (ties keep input order), so overlapping notes get different channels; `expressive.expression.gain` is not sent.
 * Bend times are computed in seconds (`timing.beatToSeconds` of the note's beats) and mapped back with `timing.secondsToBeat`. Returns the result sorted by beat, equal beats in input order.
 * Setup messages carry `mpeSetup: true`. When no event is expressive, returns `events` itself, unchanged. A note whose note-off is missing ends at its start. Other messages pass through.
 */
export function mpeEvents(events: readonly MpeEvent[], timing: MpeTiming): readonly MpeEvent[] {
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
  const made = new Map<number, MpeEvent[]>();
  for (const { event, index } of ordered) {
    if (!event.expressive || !event.noteId) continue;
    const on = timing.beatToSeconds(event.beat);
    const off = timing.beatToSeconds(offs.get(event.noteId) ?? event.beat);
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
        beat: message.time === on ? event.beat : timing.secondsToBeat(message.time),
        data: message.data,
        ...(message.kind === "setup" ? { mpeSetup: true as const } : {}),
      })),
    );
  }
  const out: MpeEvent[] = [];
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
