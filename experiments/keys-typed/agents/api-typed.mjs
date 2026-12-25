import * as R from "./rules.ts";
export function start({ voices = 1, glide = 0, legato = 0 }) {
  const k = R.newKeys();
  k.voices = voices;
  k.glide = glide;
  if (legato) k.legato = 1;
  return k;
} // the new setting: a field named legato
export function play(settings, events, frames) {
  const k = start(settings),
    n = settings.voices ?? 1,
    make = () => Array.from({ length: n }, () => new Float64Array(frames)),
    out = { pitch: make(), gate: make(), velocity: make(), trig: make() };
  let e = 0;
  for (let i = 0; i < frames; i++) {
    for (let v = 0; v < n; v++) R.settle(k, v, i);
    for (; e < events.length && events[e][0] <= i; e++) {
      const [, kind, a, b] = events[e];
      if (kind === "on") R.noteOn(k, a, b, i);
      else if (kind === "off") R.noteOff(k, a, -1);
      else if (kind === "pedal") R.setPedal(k, a);
      else if (kind === "sostenuto") R.setSostenuto(k, a);
      else R.allNotesOff(k);
    }
    for (let v = 0; v < n; v++) {
      out.pitch[v][i] = k.pitch[v];
      out.gate[v][i] = k.gate[v];
      out.velocity[v][i] = k.velocity[v];
      out.trig[v][i] = k.triggerEnd[v] >= 0 ? 1 : 0;
      R.advance(k, v);
    }
  }
  return out;
}
