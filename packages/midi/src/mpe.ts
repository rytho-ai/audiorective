/** MPE-style output for notes with `detune` or `expression`: each such note sounds on its own channel from a pool, with pitch bend for its cents and controller 74 for its timbre. Pure; times are audio seconds. */
import { expressionValue, type HitExpression } from "./midi-data";

/** Semitones either side of centre that a channel's pitch bend spans once `mpeSetupMessages` has run. */
export const MPE_BEND_SEMITONES = 48;
/** The first zero-based channel of the pool (channel 2); channel 1 is for notes without `detune` or `expression`. */
export const MPE_FIRST_CHANNEL = 1;
/** The last zero-based channel of the pool (channel 16). */
export const MPE_LAST_CHANNEL = 15;
/** Seconds between the messages that follow a pitch or timbre curve. */
export const MPE_BEND_INTERVAL = 0.01;

/** The controller a note's `timbre` curve is sent on: MPE's third dimension. */
const MPE_TIMBRE_CONTROLLER = 74;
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
  /** Channels on which every note sends its timbre, 0 without a curve: those that have been sent one, or all of them (`expectTimbre`). */
  readonly timbred: Set<number>;
};
const states = new WeakMap<object, MpeState>();
/** For a part with a timbre curve somewhere in it: from now on every note on every channel sends its timbre, so a note sounds the same before and after one with a curve, and after a jump back. */
export function expectTimbre(state: MpeState): void {
  for (let channel = MPE_FIRST_CHANNEL; channel <= MPE_LAST_CHANNEL; channel++) state.timbred.add(channel);
}
/** A fresh pool state. */
export function createMpeState(): MpeState {
  return { busyUntil: new Array<number>(16).fill(-Infinity), lastOn: new Array<number>(16).fill(-Infinity), ready: new Set(), timbred: new Set() };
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
  /** The note's curves, times in seconds from `on`; `pitch` and `timbre` are sent to a device. */
  expression?: HitExpression;
}>;
/** One message of an MPE note, with the time to send it. */
export type MpeMessage = Readonly<{
  /** Audio-context seconds. */
  time: number;
  /** Wire bytes. */
  data: Uint8Array;
  /** What the message is: a bend-range `setup`, a `bend`, a `timbre` (controller 74), or the `on`. */
  kind: "setup" | "bend" | "timbre" | "on";
}>;
/** The channel a note was given and every message that starts it, in sending order (setup, first bend, first timbre, note-on, then the bends and timbres that follow the curves); the note-off is `noteOff`. */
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
 * a pitch bend for `detune` plus the pitch curve at the note's start, the note-on, and, along a pitch curve, a bend every 10 ms to the curve's last point.
 * A `timbre` curve goes the same way as controller 74 (0..1 as 0..127), its first value before the note-on; a later note without one on that channel sends 0. `note.expression.gain` is not sent.
 */
export function mpeNoteVoice(state: MpeState, note: MpeNote): MpeVoice {
  const channel = allocate(state, note.start, Math.max(note.end, note.start));
  const messages: MpeMessage[] = [];
  if (!state.ready.has(channel)) {
    state.ready.add(channel);
    for (const data of mpeSetupMessages(channel)) messages.push({ time: note.start, data, kind: "setup" });
  }
  const { pitch, timbre } = note.expression ?? {};
  if (timbre?.length) state.timbred.add(channel);
  /** One value that follows a curve on the channel: how it reads at a time, and how it is sent. */
  const lane = (kind: "bend" | "timbre", curve: typeof pitch, value: (time: number) => number, data: (value: number) => Uint8Array) => ({
    kind,
    data,
    value,
    end: curve && curve.length > 1 ? Math.min(curve[curve.length - 1]!.time, Math.max(0, note.end - note.start)) : 0,
    last: value(0),
  });
  const lanes = [
    lane(
      "bend",
      pitch,
      (t) => bendValue(note.detune + expressionValue(pitch, t, 0)),
      (v) => bendMessage(channel, v),
    ),
  ];
  if (state.timbred.has(channel))
    lanes.push(
      lane(
        "timbre",
        timbre,
        (t) => Math.round(expressionValue(timbre, t, 0) * 127),
        (v) => Uint8Array.of(0xb0 | channel, MPE_TIMBRE_CONTROLLER, v),
      ),
    );
  for (const { kind, data, last } of lanes) messages.push({ time: note.start, data: data(last), kind });
  messages.push({ time: note.start, data: Uint8Array.of(0x90 | channel, note.pitch, note.velocity), kind: "on" });
  const follow = (l: (typeof lanes)[number], time: number) => {
    const value = l.value(time);
    if (value === l.last) return;
    l.last = value;
    messages.push({ time: note.start + time, data: l.data(value), kind: l.kind });
  };
  const longest = Math.max(...lanes.map((l) => l.end));
  for (let k = 1; k * MPE_BEND_INTERVAL < longest - 1e-9; k++)
    for (const l of lanes) if (k * MPE_BEND_INTERVAL < l.end - 1e-9) follow(l, k * MPE_BEND_INTERVAL);
  // each curve's last point, the earlier first, so the times do not go back
  for (const l of [...lanes].sort((a, b) => a.end - b.end)) if (l.end > 0) follow(l, l.end);
  messages.sort((a, b) => a.time - b.time);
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
    /** The note's curves, times in seconds from the note's start; `pitch` and `timbre` are sent. */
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
 * (the bend-range setup, a bend for `detune` plus the pitch curve's first value, the note-on, then a bend every 10 ms along the pitch curve; a timbre curve goes as controller 74 the same way), and the note-off of that `noteId` goes to the same channel.
 * When any of `events` has a timbre curve, every expressive note without one sends controller 74 at 0 before its note-on; when none has, none sends it.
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
  if (events.some((event) => event.expressive?.expression?.timbre?.length)) expectTimbre(state);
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
