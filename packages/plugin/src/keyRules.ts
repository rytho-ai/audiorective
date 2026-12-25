// The note rules, once: which voice a note takes, and what pitch, gate and velocity each voice gives. The build turns these functions into C for the plugin (native/keys.h);
// a page plays through MidiToCv, which has the same rules of its own, and tests/keys.browser.test.ts holds the two together.
// They stay within what the build can turn: numbers, the arrays of `Keys`, loops, and calls of one another. Time `t` is in samples and may have a fraction.

/** Seconds the gate stays low when a sounding voice is struck again, so an envelope starts anew. */
const GATE_DIP = 0.004;
/** Seconds the trigger stays high. */
const TRIGGER = 0.005;
/** Voices, and notes one voice can remember. */
const MAX = 16,
  STACK = 40;

/** Everything the rules remember. An array has one entry per voice unless it says otherwise. */
export interface Keys {
  voices: number;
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
  /** Octaves from C4, now, and where it glides to. */
  pitch: Float64Array;
  goal: Float64Array;
  /** The part of the way it goes per sample, 0 when it does not glide. */
  pull: Float64Array;
  gate: Float64Array;
  velocity: Float64Array;
  /** When the trigger ends, -1 when it is low. */
  triggerEnd: Float64Array;
  /** When a strike that waits for the low gate sounds, -1 for none, and as what. */
  due: Float64Array;
  duePitch: Float64Array;
  dueVelocity: Float64Array;
  /** One voice only: the keys down, oldest first, when each was struck, and how many. */
  stack: Float64Array;
  stackSince: Float64Array;
  stacked: number;
  strikes: number;
  pedal: number;
  /** Per key: 1 when it was let go while the pedal is down. */
  waiting: Float64Array;
}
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
  waiting: new Float64Array(128),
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
  } else sound(k, v, pitchOf(note), velocity, 0, t);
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
  }
  k.stacked -= 1;
}
/** The voice for a note: the one that plays it already, else the lowest free one, else the oldest. */
function pickVoice(k: Keys, note: number): number {
  let same = -1;
  let free = -1;
  let oldest = 0;
  for (let v = 0; v < k.voices; v++) {
    if (k.held[v]! > 0) {
      if (same < 0 && k.note[v]! === note) same = v;
      if (k.held[oldest]! === 0 || k.order[v]! < k.order[oldest]!) oldest = v;
    } else if (free < 0) free = v;
  }
  return same >= 0 ? same : free >= 0 ? free : oldest;
}
/** Remembers a key for the one voice there is. */
function pushKey(k: Keys, note: number, t: number): void {
  for (let i = k.stacked - 1; i >= 0; i--)
    if (k.stack[i]! === note) {
      const top = i === k.stacked - 1;
      unstack(k, i);
      if (top && k.stacked > 0 && k.due[0]! < 0) moveTo(k, 0, pitchOf(k.stack[k.stacked - 1]!), 1); // MidiToCv: the key below shows for the 4 ms the gate is low
    }
  if (k.stacked >= STACK) unstack(k, 0);
  k.stack[k.stacked] = note;
  k.stackSince[k.stacked] = t;
  k.stacked += 1;
}
/** Returns the voice. */
export function noteOn(k: Keys, note: number, velocity: number, t: number): number {
  k.waiting[note] = 0;
  let v = 0;
  if (k.voices > 1) v = pickVoice(k, note);
  else pushKey(k, note, t);
  strike(k, v, note, velocity, t);
  return v;
}
/** `since`: only what was struck by then, or -1 for all. */
function release(k: Keys, note: number, since: number): void {
  if (k.voices > 1) {
    for (let v = 0; v < MAX; v++) if (k.held[v]! > 0 && k.note[v]! === note && (since < 0 || k.since[v]! <= since)) silence(k, v);
    return;
  }
  for (let i = k.stacked - 1; i >= 0; i--)
    if (k.stack[i]! === note && (since < 0 || k.stackSince[i]! <= since)) {
      const top = i === k.stacked - 1;
      unstack(k, i);
      if (k.stacked === 0) silence(k, 0);
      else if (top) {
        const below = k.stack[k.stacked - 1]!;
        k.note[0] = below;
        if (k.due[0]! >= 0)
          k.duePitch[0] = pitchOf(below); // still waiting to sound: it sounds as the key below
        else moveTo(k, 0, pitchOf(below), 1);
      }
    }
}
export function noteOff(k: Keys, note: number, since: number): void {
  if (k.pedal === 0) release(k, note, since);
  else k.waiting[note] = 1;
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
export function allNotesOff(k: Keys): void {
  for (let n = 0; n < 128; n++) k.waiting[n] = 0;
  k.stacked = 0;
  for (let v = 0; v < MAX; v++) if (k.held[v]! > 0) silence(k, v);
}

/** How many voices play from now on; those above fall silent. */
export function setVoices(k: Keys, voices: number): void {
  if (voices === k.voices) return;
  for (let v = 0; v < MAX; v++) if (v >= voices && k.held[v]! > 0) silence(k, v);
  k.stacked = 0;
  k.voices = voices;
  if (voices === 1 && k.held[0]! > 0) {
    k.stack[0] = k.note[0]!;
    k.stackSince[0] = k.since[0]!;
    k.stacked = 1;
  }
}

/** The rules as text, for a worklet and for the plugin build. A function used above must be in this list. */
export const RULES = [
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
    noteOn,
    release,
    noteOff,
    setPedal,
    allNotesOff,
    setVoices,
  ].map(String),
].join("\n");

/** The rules as a kernel for the build. Every function `native/keys.h` calls has to be called here once, with arguments of the same kinds. */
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
