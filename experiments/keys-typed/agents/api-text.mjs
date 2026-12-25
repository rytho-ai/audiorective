import { RULES, SIZE } from "./rules.mjs";
const R = new Function(
  RULES +
    "; return { F, PITCH, GATE, VEL, TRIG, GLIDE, LEGATO: typeof LEGATO === 'undefined' ? -1 : LEGATO, start, settle, move, noteOn, noteOff, pedal, allOff, setSostenuto: typeof setSostenuto === 'undefined' ? null : setSostenuto };",
)();
export function start({ voices = 1, glide = 0, legato = 0 }) {
  const m = new Float64Array(SIZE);
  R.start(m, voices, 48000);
  m[R.GLIDE] = glide;
  if (legato) m[R.LEGATO] = 1;
  return m;
} // the new setting: a constant named LEGATO, its place in m
export function play(settings, events, frames) {
  const m = start(settings),
    n = settings.voices ?? 1,
    make = () => Array.from({ length: n }, () => new Float64Array(frames)),
    out = { pitch: make(), gate: make(), velocity: make(), trig: make() };
  let e = 0;
  for (let i = 0; i < frames; i++) {
    for (let v = 0; v < n; v++) R.settle(m, v, i);
    for (; e < events.length && events[e][0] <= i; e++) {
      const [, k, a, b] = events[e];
      if (k === "on") R.noteOn(m, a, b, i);
      else if (k === "off") R.noteOff(m, a, -1);
      else if (k === "pedal") R.pedal(m, a);
      else if (k === "sostenuto") R.setSostenuto(m, a);
      else R.allOff(m);
    }
    for (let v = 0; v < n; v++) {
      out.pitch[v][i] = m[v * R.F + R.PITCH];
      out.gate[v][i] = m[v * R.F + R.GATE];
      out.velocity[v][i] = m[v * R.F + R.VEL];
      out.trig[v][i] = m[v * R.F + R.TRIG] >= 0 ? 1 : 0;
      R.move(m, v);
    }
  }
  return out;
}
