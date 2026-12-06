// Patches the polyphonic demo into the running app (paste into the page, or `agent-browser eval "$(cat measure/setup-poly.js)"`):
// MIDI·CV (voices) -> VCO saw -> VCF -> VCA (ENV on Gate) -> MIXER -> OUT. Returns the module ids.
(() => {
  const { store } = window.rack;
  const voices = Number(window.POLY_VOICES ?? 4);
  store.dispatch({
    type: "loadPatch",
    patch: {
      format: "audiorective-rack",
      version: 1,
      name: "Poly demo",
      settings: { tempo: 120, clockRun: 1 },
      modules: [],
      cables: [],
      midiMap: [],
    },
  });
  const add = (t, values) => store.dispatch({ type: "addModule", moduleType: t, values }).id;
  const kb = add("midicv", { voices });
  const vco = add("vco", { frequency: 261.63 });
  const vcf = add("vcf", { cutoff: 4000, reso: 3 });
  const env = add("env", { attack: 0.01, decay: 0.3, sustain: 0.7, release: 0.4 });
  const vca = add("vca", { level: 0 });
  const mix = add("mixer", { ch1: 0.6 });
  const out = add("out");
  const w = (a, ja, b, jb) => store.dispatch({ type: "connect", from: { module: a, jack: ja }, to: { module: b, jack: jb } });
  w(kb, "voct", vco, "voct");
  w(kb, "gate", env, "gate");
  w(vco, window.POLY_WAVE ?? "saw", vcf, "in");
  w(vcf, "lp", vca, "in");
  w(env, "env", vca, "cv");
  w(env, "env", vcf, "cutoff");
  w(vca, "out", mix, "in1");
  w(mix, "mix", out, "l");
  w(mix, "mix", out, "r");
  return JSON.stringify({ kb, vco, vcf, env, vca, mix, out });
})();
