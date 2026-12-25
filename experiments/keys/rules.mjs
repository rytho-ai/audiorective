// The note rules, once: text, because a dsp() prelude is text. All state is one Float64Array `m`; time is in samples and may have a fraction.
export const SIZE = 1600;
export const RULES = `
const F = 16, NOTE = 0, HELD = 1, TICK = 2, SINCE = 3, PITCH = 4, GOAL = 5, PULL = 6, GATE = 7, VEL = 8, TRIG = 9, DUE = 10, NEXT = 11, NEXTVEL = 12, SLIDE = 13;
const STACK = 1000, COUNT = 1100, TICKS = 1101, PEDAL = 1102, VOICES = 1103, RATE = 1104, GLIDE = 1105, BEND = 1106, WAIT = 1200;
function start(m, voices, rate) { for (let v = 0; v < 16; v++) { m[v * F + NOTE] = -1; m[v * F + DUE] = -1; m[v * F + TRIG] = -1; } m[VOICES] = voices; m[RATE] = rate; }
function pitchOf(note) { return (note - 60) / 12; }
function toward(m, v, pitch, slide) {
  m[v * F + GOAL] = pitch;
  m[v * F + PULL] = slide > 0 && m[GLIDE] > 0 ? 1 - Math.exp(-3 / (m[GLIDE] * m[RATE])) : 0;
  if (m[v * F + PULL] === 0) m[v * F + PITCH] = pitch;
}
function sound(m, v, pitch, vel, slide, t) { toward(m, v, pitch, slide); m[v * F + VEL] = vel; m[v * F + GATE] = 1; m[v * F + TRIG] = t + 0.005 * m[RATE]; m[v * F + DUE] = -1; }
// what was put off until the gate has been low long enough
function settle(m, v, t) { if (m[v * F + DUE] >= 0 && t >= m[v * F + DUE]) sound(m, v, m[v * F + NEXT], m[v * F + NEXTVEL], 1, m[v * F + DUE]); if (m[v * F + TRIG] >= 0 && t >= m[v * F + TRIG]) m[v * F + TRIG] = -1; }
function strike(m, v, note, vel, t) {
  const struck = m[v * F + HELD] > 0;
  m[v * F + NOTE] = note; m[v * F + HELD] = 1; m[v * F + SINCE] = t; m[TICKS] += 1; m[v * F + TICK] = m[TICKS];
  if (struck) { m[v * F + GATE] = 0; m[v * F + DUE] = t + 0.004 * m[RATE]; m[v * F + NEXT] = pitchOf(note); m[v * F + NEXTVEL] = vel; }
  else sound(m, v, pitchOf(note), vel, 0, t);
}
function drop(m, v) { m[v * F + HELD] = 0; m[v * F + GATE] = 0; m[v * F + DUE] = -1; m[v * F + NOTE] = -1; }
function unstack(m, i) { for (let k = i; k < m[COUNT] - 1; k++) { m[STACK + 2 * k] = m[STACK + 2 * k + 2]; m[STACK + 2 * k + 1] = m[STACK + 2 * k + 3]; } m[COUNT] -= 1; }
// returns the voice
function noteOn(m, note, vel, t) {
  m[WAIT + note] = 0;
  let v = 0;
  if (m[VOICES] > 1) {
    let same = -1, free = -1, old = 0;
    for (let k = 0; k < m[VOICES]; k++) {
      if (m[k * F + HELD] > 0) { if (same < 0 && m[k * F + NOTE] === note) same = k; if (m[old * F + HELD] === 0 || m[k * F + TICK] < m[old * F + TICK]) old = k; }
      else if (free < 0) free = k;
    }
    v = same >= 0 ? same : free >= 0 ? free : old;
  } else {
    for (let i = m[COUNT] - 1; i >= 0; i--) if (m[STACK + 2 * i] === note) {
      const top = i === m[COUNT] - 1;
      unstack(m, i);
      if (top && m[COUNT] > 0 && m[DUE] < 0) toward(m, 0, pitchOf(m[STACK + 2 * m[COUNT] - 2]), 1); // MidiToCv: the one below shows for the 4 ms the gate is low
    }
    if (m[COUNT] >= 40) unstack(m, 0);
    m[STACK + 2 * m[COUNT]] = note; m[STACK + 2 * m[COUNT] + 1] = t; m[COUNT] += 1;
  }
  strike(m, v, note, vel, t);
  return v;
}
// since: only what began by then, or -1
function release(m, note, since) {
  if (m[VOICES] > 1) { for (let v = 0; v < 16; v++) if (m[v * F + HELD] > 0 && m[v * F + NOTE] === note && (since < 0 || m[v * F + SINCE] <= since)) drop(m, v); return; }
  for (let i = m[COUNT] - 1; i >= 0; i--) if (m[STACK + 2 * i] === note && (since < 0 || m[STACK + 2 * i + 1] <= since)) {
    const top = i === m[COUNT] - 1;
    unstack(m, i);
    if (m[COUNT] === 0) drop(m, 0);
    else if (top) {
      const below = m[STACK + 2 * m[COUNT] - 2];
      m[NOTE] = below;
      if (m[DUE] >= 0) m[NEXT] = pitchOf(below); // still waiting to sound: it sounds as the one below
      else toward(m, 0, pitchOf(below), 1);
    }
  }
}
function noteOff(m, note, since) {
  if (m[PEDAL] === 0) release(m, note, since);
  else if (m[WAIT + note] === 0) { m[TICKS] += 1; m[WAIT + note] = m[TICKS]; }
}
// the pedal comes up: what waited is let go in the order the keys were
function pedal(m, down) {
  m[PEDAL] = down;
  let left = down === 0 ? 1 : 0;
  while (left > 0) {
    let first = -1;
    for (let n = 0; n < 128; n++) if (m[WAIT + n] > 0 && (first < 0 || m[WAIT + n] < m[WAIT + first])) first = n;
    if (first < 0) left = 0;
    else { m[WAIT + first] = 0; release(m, first, -1); }
  }
}
function allOff(m) { for (let n = 0; n < 128; n++) m[WAIT + n] = 0; m[COUNT] = 0; for (let v = 0; v < 16; v++) if (m[v * F + HELD] > 0) drop(m, v); }
// after a sample was read
function move(m, v) { if (m[v * F + PULL] > 0) m[v * F + PITCH] += (m[v * F + GOAL] - m[v * F + PITCH]) * m[v * F + PULL]; }
// one event: 1 on, 2 off, 3 pedal, 4 all off, 5 bend (-1 to 1, times its range in semitones)
function event(m, kind, a, b, t) { if (kind === 1) noteOn(m, a, b, t); else if (kind === 2) noteOff(m, a, -1); else if (kind === 3) pedal(m, a); else if (kind === 4) allOff(m); else if (kind === 5) m[BEND] = (a * b) / 12; }
`;
export const make = () =>
  new Function(
    `${RULES}; return { F, PITCH, GATE, VEL, TRIG, DUE, GOAL, PULL, NOTE, HELD, BEND, GLIDE, VOICES, COUNT, start, settle, move, event, noteOn, noteOff, release, pedal, allOff, drop };`,
  )();
/** Plays events [sample, kind, a, b] through the rules: { pitch, gate, vel, trig } per voice, and bend. */
export function play(R, events, frames, voices, rate, glide) {
  const m = new Float64Array(SIZE);
  R.start(m, voices, rate);
  m[R.GLIDE] = glide;
  const make = () => Array.from({ length: voices }, () => new Float32Array(frames));
  const out = { pitch: make(), gate: make(), velocity: make(), trig: make(), bend: [new Float32Array(frames)] };
  let e = 0;
  for (let i = 0; i < frames; i++) {
    for (let v = 0; v < voices; v++) R.settle(m, v, i);
    for (; e < events.length && events[e][0] <= i; e++) R.event(m, events[e][1], events[e][2], events[e][3], i);
    for (let v = 0; v < voices; v++) {
      out.pitch[v][i] = m[v * R.F + R.PITCH];
      out.gate[v][i] = m[v * R.F + R.GATE];
      out.velocity[v][i] = m[v * R.F + R.VEL];
      out.trig[v][i] = m[v * R.F + R.TRIG] >= 0 ? 1 : 0;
      R.move(m, v);
    }
    out.bend[0][i] = m[R.BEND];
  }
  return out;
}
/** A random tune: notes from few keys, so that they meet, `gap` samples apart at least. */
export function tune(seed, frames, gap, spread) {
  let s = seed * 7919 + 13;
  const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 2 ** 32);
  const out = [];
  const down = new Set();
  let pedal = 0;
  for (let at = 200; at < frames - 400; at += gap + Math.floor(r() * spread)) {
    const x = r();
    const note = 55 + Math.floor(r() * 7);
    if (x < 0.5) (out.push([at, 1, note, 0.2 + 0.8 * r()]), down.add(note));
    else if (x < 0.88 && down.size) {
      const n = [...down][Math.floor(r() * down.size)];
      (out.push([at, 2, n, 0]), down.delete(n));
    } else if (x < 0.92) out.push([at, 5, 2 * r() - 1, 2]);
    else if (x < 0.97) out.push([at, 3, (pedal = 1 - pedal), 0]);
    else (out.push([at, 4, 0, 0]), down.clear());
  }
  return out;
}
