// The rules that turn notes into signals, once: which voice a note takes, and what pitch, gate, velocity and trigger each voice gives. `MidiToCv` asks them through
// `KeySchedule`. They know no audio and no future: they are told what happens in the order it happens.
// Kept to numbers, the arrays of `Keys`, loops and calls of one another, so that a build can turn them into another language.

/** Seconds the gate stays low when a sounding voice is struck again, so an envelope starts anew. */
const GATE_DIP = 0.004;
/** Seconds the trigger stays high. */
const TRIGGER = 0.005;
/** Voices, and notes one voice can remember. */
const MAX = 16,
  STACK = 40;

/** Everything the rules remember. An array has one entry per voice unless it says otherwise. */
export interface Keys {
  /** How many voices play. */
  voices: number;
  /** Samples per second, or whatever unit `t` counts in. */
  sampleRate: number;
  /** Seconds. */
  glide: number;
  /** The key a voice plays, -1 for none. */
  note: Float64Array;
  /** 1 while its key is down or kept by the pedal. */
  held: Float64Array;
  /** Counts strikes: the lowest is the oldest. */
  order: Float64Array;
  /** When it was struck. */
  since: Float64Array;
  /** Octaves from C4, now. */
  pitch: Float64Array;
  /** The pitch it glides to. */
  goal: Float64Array;
  /** The part of the way it goes per sample, 0 when it does not glide. */
  pull: Float64Array;
  /** 1 while it sounds, 0 in its tail and for a moment before a new strike. */
  gate: Float64Array;
  /** 0 to 1, of its latest strike. */
  velocity: Float64Array;
  /** When the trigger ends, -1 when it is low. */
  triggerEnd: Float64Array;
  /** When a strike that waits for the low gate sounds, -1 for none, and as what. */
  due: Float64Array;
  /** The pitch it will have. */
  duePitch: Float64Array;
  /** The velocity it will have. */
  dueVelocity: Float64Array;
  /** One voice only: the keys down, oldest first, when each was struck, and how many. */
  stack: Float64Array;
  /** When each key of the stack was struck. */
  stackSince: Float64Array;
  /** How many keys the stack holds. */
  stacked: number;
  /** Strikes so far. */
  strikes: number;
  /** 1 while the sustain pedal is down. */
  pedal: number;
  /** 1 when it is known that a later note will need it: a note that may choose takes another. All 0 for one who does not know the future. */
  booked: Float64Array;
  /** Per key: 1 when it was let go while the pedal is down. */
  waiting: Float64Array;
  /** The number the next strike gets: set it before `noteOn` or `strikeOn`. One who does not read `by` leaves it. */
  asker: number;
  /** The number of the strike whose pitch and velocity the voice gives, 0 before the first. A release leaves it, for the tail. */
  by: Float64Array;
  /** The same of the strike that waits for the low gate. */
  dueBy: Float64Array;
  /** The same of each key of `stack`. */
  stackBy: Float64Array;
}
/** Keys with nothing played. */
export const newKeys = (): Keys => ({
  voices: 1,
  sampleRate: 48000,
  glide: 0,
  note: new Float64Array(16).fill(-1),
  held: new Float64Array(16),
  order: new Float64Array(16),
  since: new Float64Array(16),
  pitch: new Float64Array(16),
  goal: new Float64Array(16),
  pull: new Float64Array(16),
  gate: new Float64Array(16),
  velocity: new Float64Array(16),
  triggerEnd: new Float64Array(16).fill(-1),
  due: new Float64Array(16).fill(-1),
  duePitch: new Float64Array(16),
  dueVelocity: new Float64Array(16),
  stack: new Float64Array(41),
  stackSince: new Float64Array(41),
  stacked: 0,
  strikes: 0,
  pedal: 0,
  booked: new Float64Array(16),
  waiting: new Float64Array(128),
  asker: 0,
  by: new Float64Array(16),
  dueBy: new Float64Array(16),
  stackBy: new Float64Array(41),
});

function pitchOf(note: number): number {
  return (note - 60) / 12;
}
function moveTo(k: Keys, v: number, pitch: number, slide: number): void {
  k.goal[v] = pitch;
  k.pull[v] = slide > 0 && k.glide > 0 ? 1 - Math.exp(-3 / (k.glide * k.sampleRate)) : 0;
  if (k.pull[v] === 0) k.pitch[v] = pitch;
}
function sound(k: Keys, v: number, pitch: number, velocity: number, slide: number, t: number): void {
  moveTo(k, v, pitch, slide);
  k.velocity[v] = velocity;
  k.gate[v] = k.held[v]!; // let go while it waited: the pitch and the velocity still arrive, for the tail
  k.triggerEnd[v] = t + TRIGGER * k.sampleRate;
  k.due[v] = -1;
}
/** Before a sample is read: what was waiting for this time happens. */
export function settle(k: Keys, v: number, t: number): void {
  if (k.due[v]! >= 0 && t >= k.due[v]!) {
    // the time may lie between two samples: the glide that ends goes back to it, the one that begins has come some way since
    const late = t - k.due[v]!;
    if (k.pull[v]! > 0) k.pitch[v] = k.goal[v]! + (k.pitch[v]! - k.goal[v]!) * Math.pow(1 - k.pull[v]!, -late);
    k.by[v] = k.dueBy[v]!;
    sound(k, v, k.duePitch[v]!, k.dueVelocity[v]!, 1, k.due[v]!);
    if (k.pull[v]! > 0) k.pitch[v] = k.goal[v]! + (k.pitch[v]! - k.goal[v]!) * Math.pow(1 - k.pull[v]!, late);
  }
  if (k.triggerEnd[v]! >= 0 && t >= k.triggerEnd[v]!) k.triggerEnd[v] = -1;
}
/** After a sample is read: the glide goes on. */
export function advance(k: Keys, v: number): void {
  if (k.pull[v]! > 0) k.pitch[v] = k.pitch[v]! + (k.goal[v]! - k.pitch[v]!) * k.pull[v]!;
}
function strike(k: Keys, v: number, note: number, velocity: number, t: number): void {
  const sounding = k.held[v]! > 0;
  k.note[v] = note;
  k.held[v] = 1;
  k.since[v] = t;
  k.strikes += 1;
  k.order[v] = k.strikes;
  if (sounding) {
    k.gate[v] = 0;
    k.due[v] = t + GATE_DIP * k.sampleRate;
    k.duePitch[v] = pitchOf(note);
    k.dueVelocity[v] = velocity;
    k.dueBy[v] = k.asker;
  } else {
    k.by[v] = k.asker;
    sound(k, v, pitchOf(note), velocity, 0, t);
  }
}
function silence(k: Keys, v: number): void {
  k.held[v] = 0;
  k.gate[v] = 0;
  k.note[v] = -1;
}
function unstack(k: Keys, i: number): void {
  for (let j = i; j < k.stacked - 1; j++) {
    k.stack[j] = k.stack[j + 1]!;
    k.stackSince[j] = k.stackSince[j + 1]!;
    k.stackBy[j] = k.stackBy[j + 1]!;
  }
  k.stacked -= 1;
}
/** The voice for a note: the one that plays it already, else the lowest free one, those not booked first, else the oldest. */
export function pickVoice(k: Keys, note: number): number {
  let same = -1;
  let quiet = -1;
  let free = -1;
  let oldest = 0;
  for (let v = 0; v < k.voices; v++) {
    if (k.held[v]! > 0) {
      if (same < 0 && k.note[v]! === note) same = v;
      if (k.held[oldest]! === 0 || k.order[v]! < k.order[oldest]!) oldest = v;
    } else {
      if (free < 0) free = v;
      if (quiet < 0 && k.booked[v]! === 0) quiet = v;
    }
  }
  return same >= 0 ? same : quiet >= 0 ? quiet : free >= 0 ? free : oldest;
}
/** Remembers a key for the one voice there is. */
function pushKey(k: Keys, note: number, t: number): void {
  for (let i = k.stacked - 1; i >= 0; i--)
    if (k.stack[i]! === note) {
      const top = i === k.stacked - 1;
      unstack(k, i);
      if (top && k.stacked > 0 && k.due[0]! < 0) {
        moveTo(k, 0, pitchOf(k.stack[k.stacked - 1]!), 1); // MidiToCv: the key below shows for the 4 ms the gate is low
        k.by[0] = k.stackBy[k.stacked - 1]!;
      }
    }
  if (k.stacked >= STACK) unstack(k, 0);
  k.stack[k.stacked] = note;
  k.stackSince[k.stacked] = t;
  k.stackBy[k.stacked] = k.asker;
  k.stacked += 1;
}
/** Strikes a note on a voice already chosen. */
export function strikeOn(k: Keys, v: number, note: number, velocity: number, t: number): void {
  k.waiting[note] = 0;
  if (k.voices === 1) pushKey(k, note, t);
  else if (v === 0) k.stacked = 0;
  // a key under the one that sounds has a voice of its own from now on
  else for (let i = k.stacked - 1; i >= 0; i--) if (k.stack[i]! === note) unstack(k, i);
  strike(k, v, note, velocity, t);
}
/** Returns the voice. */
export function noteOn(k: Keys, note: number, velocity: number, t: number): number {
  const v = k.voices > 1 ? pickVoice(k, note) : 0;
  strikeOn(k, v, note, velocity, t);
  return v;
}
/** When the key that sounds as `note` was struck, the latest if there are several, or -1. */
export function heldSince(k: Keys, note: number): number {
  let since = -1;
  if (k.voices > 1) {
    for (let v = 0; v < MAX; v++) if (k.held[v]! > 0 && k.note[v]! === note && k.since[v]! > since) since = k.since[v]!;
  }
  if (k.voices === 1 || k.stacked > 1) {
    for (let i = 0; i < k.stacked; i++) if (k.stack[i]! === note && k.stackSince[i]! > since) since = k.stackSince[i]!;
  }
  return since;
}
/** `since`: only the strike of that very time, or -1 for every one of the key. */
function release(k: Keys, note: number, since: number): void {
  if (k.voices > 1) {
    for (let v = k.stacked > 1 ? 1 : 0; v < MAX; v++)
      if (k.held[v]! > 0 && k.note[v]! === note && (since < 0 || k.since[v]! === since)) silence(k, v);
    if (k.stacked < 2) return;
  }
  for (let i = k.stacked - 1; i >= 0; i--)
    if (k.stack[i]! === note && (since < 0 || k.stackSince[i]! === since)) {
      const top = i === k.stacked - 1;
      unstack(k, i);
      if (k.stacked === 0) silence(k, 0);
      else if (top) {
        const below = k.stack[k.stacked - 1]!;
        k.note[0] = below;
        k.since[0] = k.stackSince[k.stacked - 1]!;
        if (k.due[0]! >= 0) {
          // still waiting to sound: it sounds as the key below
          k.duePitch[0] = pitchOf(below);
          k.dueBy[0] = k.stackBy[k.stacked - 1]!;
        } else {
          moveTo(k, 0, pitchOf(below), 1);
          k.by[0] = k.stackBy[k.stacked - 1]!;
        }
      }
    }
}
/** 1 when the strike of `note` at `since` still sounds. */
function sounds(k: Keys, note: number, since: number): number {
  if (k.voices > 1) {
    for (let v = 0; v < MAX; v++) if (k.held[v]! > 0 && k.note[v]! === note && k.since[v]! === since) return 1;
  }
  if (k.voices === 1 || k.stacked > 1) {
    for (let i = 0; i < k.stacked; i++) if (k.stack[i]! === note && k.stackSince[i]! === since) return 1;
  }
  return 0;
}
/** `since` as in `release`. */
export function noteOff(k: Keys, note: number, since: number): void {
  if (k.pedal === 0) release(k, note, since);
  else if (since < 0 || sounds(k, note, since) > 0) k.waiting[note] = 1;
}
/** The pedal comes up: the keys that wait are let go, the oldest first, so that one voice does not touch a key below on its way out. */
export function setPedal(k: Keys, down: number): void {
  k.pedal = down;
  if (down > 0) return;
  if (k.voices > 1) {
    for (let n = 0; n < 128; n++) if (k.waiting[n]! > 0) release(k, n, -1);
  } else {
    let i = 0;
    while (i < k.stacked) {
      const note = k.stack[i]!;
      if (k.waiting[note]! > 0) release(k, note, -1);
      else i += 1;
    }
  }
  for (let n = 0; n < 128; n++) k.waiting[n] = 0;
}
/** Ends every note, those the pedal keeps too. */
export function allNotesOff(k: Keys): void {
  for (let n = 0; n < 128; n++) k.waiting[n] = 0;
  k.stacked = 0;
  for (let v = 0; v < MAX; v++) if (k.held[v]! > 0) silence(k, v);
}

/** How many voices play from now on; those above fall silent. */
export function setVoices(k: Keys, voices: number): void {
  if (voices === k.voices) return;
  for (let v = 0; v < MAX; v++) if (v >= voices && k.held[v]! > 0) silence(k, v);
  k.voices = voices;
  if (k.stacked > 1) return; // struck while there was one voice: it still goes back to the keys below
  k.stacked = 0;
  if (voices === 1 && k.held[0]! > 0) {
    k.stack[0] = k.note[0]!;
    k.stackSince[0] = k.since[0]!;
    k.stackBy[0] = k.due[0]! >= 0 ? k.dueBy[0]! : k.by[0]!;
    k.stacked = 1;
  }
}

/** The rules as text, for a build that turns them into another language. Every function above must be in this list. */
const RULES = [
  `const GATE_DIP = ${GATE_DIP}, TRIGGER = ${TRIGGER}, MAX = ${MAX}, STACK = ${STACK};`,
  ...[
    pitchOf,
    moveTo,
    sound,
    settle,
    advance,
    strike,
    silence,
    unstack,
    pickVoice,
    pushKey,
    strikeOn,
    noteOn,
    release,
    sounds,
    noteOff,
    setPedal,
    allNotesOff,
    setVoices,
  ].map(String),
].join("\n");
/** The rules as a kernel for the build of `@audiorective/plugin`. Every function its `native/keys.h` calls has to be called here once, with arguments of the same kinds. */
export const KEY_KERNEL = {
  prelude: RULES,
  state: newKeys,
  sample({ state: k, inputs: { a, b, t } }: { state: Keys; inputs: Readonly<Record<string, number>> }): void {
    settle(k, a!, t!);
    advance(k, a!);
    noteOn(k, a!, b!, t!);
    noteOff(k, a!, b!);
    setPedal(k, a!);
    setVoices(k, a!);
    allNotesOff(k);
  },
};
