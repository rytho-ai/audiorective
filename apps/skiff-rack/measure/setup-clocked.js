// Adds the six P3 modules to the default rack and patches a clocked bass line: CLOCK x2 -> SEQ clock, CLOCK x1 -> LFO clock (Sync),
// VCO saw -> SCOPE A, ENV -> SCOPE B, NOISE and VCO square -> MIXER, MIDI·CV V/Oct -> VCO PWM.
(() => {
  const s = window.rack.store;
  const ids = {};
  for (const t of ["clock", "midicv", "lfo", "noise", "mixer", "scope"]) ids[t] = s.dispatch({ type: "addModule", moduleType: t, row: 1 }).id;
  const c = (a, ja, b, jb) => s.dispatch({ type: "connect", from: { module: a, jack: ja }, to: { module: b, jack: jb } }).ok;
  const r = [
    c(ids.clock, "x2", "m1", "clock"),
    c(ids.clock, "x1", ids.lfo, "clock"),
    c("m2", "saw", ids.scope, "ina"),
    c("m4", "env", ids.scope, "inb"),
    c(ids.noise, "white", ids.mixer, "in1"),
    c("m2", "sqr", ids.mixer, "in2"),
    c(ids.midicv, "voct", "m2", "pwm"),
  ];
  s.dispatch({ type: "setValue", module: ids.lfo, param: "sync", value: 1 });
  s.dispatch({ type: "setValue", module: ids.lfo, param: "rate", value: 0.5 });
  return JSON.stringify({ ids, r });
})();
