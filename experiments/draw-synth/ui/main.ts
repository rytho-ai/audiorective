// The window of Draw Synth: the app's own face, wired to the plugin instead of the app's engine. The same page plays by itself in a browser.
import { openPlugin, type PluginHold } from "@audiorective/plugin";
import { Drawing, RATIOS, releaseOf } from "../../../apps/draw-synth/src/engine/drawing";
import { PRESETS, playedWave, sidebands, toTable } from "../../../apps/draw-synth/src/engine/wave";
import { createShell } from "../../../apps/draw-synth/src/shell";
import type { ControlName } from "../../../apps/draw-synth/src/shell";
import plugin, { type Kept } from "../plugin";

const synth = openPlugin(plugin);
const knobs = synth.params;
type Id = keyof typeof knobs;
const shell = createShell(document.getElementById("root")!, { variant: "plugin" });
let stale = true; // the picture is behind the sound's settings

class PluginDrawing extends Drawing {
  /** While it hands its own drawing over, what comes back is not news. */
  private giving = false;
  protected override changed(): void {
    stale = true;
    this.giving = true;
    synth.data.wave.set(toTable(this.effective()), { name: this.presetName() });
    const drawn = Array.from(this.drawn, (x) => Math.round(x * 1e4) / 1e4);
    synth.saved.set({ drawn, preset: this.preset, edited: this.edited, smooth: this.knobs.smooth });
    this.giving = false;
  }
  smooth(v: number): void {
    this.knobs.smooth = v;
    this.changed();
  }
  /** A project was opened: the drawing it holds takes the place of this one. */
  take(k: Kept): void {
    if (this.giving) return;
    const preset = PRESETS[k.preset] ? k.preset : 0;
    this.preset = preset;
    this.edited = k.edited;
    this.drawn = k.drawn?.length === this.drawn.length ? Float32Array.from(k.drawn) : PRESETS[preset]!.make();
    this.knobs.smooth = k.smooth;
    this.undoStack.length = this.redoStack.length = 0;
    shell.setKnob("smooth", k.smooth);
    stale = true;
  }
}
const drawing = new PluginDrawing();
drawing.tool = shell.getState().tool;
synth.saved.subscribe((k) => drawing.take(k), { immediate: true });

shell.on("tool", (t) => (drawing.tool = t));
shell.on("undo", () => drawing.undo());
shell.on("redo", () => drawing.redo());
shell.on("preset", (d) => drawing.stepPreset(d));
shell.on("stroke", (s) => drawing.stroke(s));
shell.on("harmStroke", (s) => drawing.harmStroke(s));

// what each control of the window turns; Release is how long a plucked note rings, held or not
const FM_MAX = knobs.fmDepth.max!;
const TURNS: Partial<Record<ControlName, Id[]>> = {
  morph: ["morph"],
  release: ["decay", "release"],
  drive: ["drive"],
  echo: ["echo"],
  volume: ["volume"],
  fmDepth: ["fmDepth"],
};
const holds = new Map<ControlName, PluginHold>();
shell.on("grab", (name) => {
  const ids = TURNS[name];
  if (ids && !holds.has(name)) holds.set(name, synth.hold(...ids));
});
shell.on("drop", (name) => {
  holds.get(name)?.release();
  holds.delete(name);
});
shell.on("knob", ({ name, value }) => {
  if (name === "fuzz") drawing.knobs.fuzz = value;
  else if (name === "smooth") drawing.smooth(value);
  else if (name === "morph") knobs.morph.value = value;
  else synth.set({ decay: releaseOf(value), release: releaseOf(value) });
});
shell.on("fader", ({ name, value }) => {
  if (name !== "tempo") knobs[name].value = value;
});
shell.on("fmDepth", (v) => (knobs.fmDepth.value = v * FM_MAX));
shell.on("fmRatio", (d) => {
  // from a ratio in between, which automation can leave, on to the next one of the list
  const at = knobs.fmRatio.value;
  const next = d > 0 ? RATIOS.find((r) => r > at + 1e-3) : RATIOS.findLast((r) => r < at - 1e-3);
  knobs.fmRatio.value = next ?? (d > 0 ? RATIOS[0]! : RATIOS.at(-1)!);
});
const show = { immediate: true };
knobs.morph.subscribe((v) => shell.setKnob("morph", v), show);
knobs.decay.subscribe((v) => shell.setKnob("release", (v - releaseOf(0)) / (releaseOf(1) - releaseOf(0)), `${Math.round(v * 1000)}ms`), show);
for (const name of ["drive", "echo", "volume"] as const) knobs[name].subscribe((v) => shell.setFader(name, v), show);
knobs.fmDepth.subscribe((v) => (shell.setFmDepth(v / FM_MAX), (stale = true)), show);
knobs.fmRatio.subscribe((v) => (shell.setFmRatio(`×${+v.toFixed(2)}`), (stale = true)), show);

// notes: the ring is the octave from C3; every octave the DAW plays lights it
const C3 = 48;
shell.on("key", ({ key, on }) => (on ? synth.noteOn(C3 + key, 0.9) : synth.noteOff(C3 + key)));
synth.notes.subscribe((list) => shell.setKeys(new Set(list.map((n) => n % 12))), show);
// ▶ strikes one note over and over, to hear the wave while drawing it
let again: ReturnType<typeof setInterval> | undefined;
shell.on("toggle", () => {
  const strike = () => {
    synth.noteOn(C3, 0.9);
    setTimeout(() => synth.noteOff(C3), 350);
  };
  if (again === undefined) {
    strike();
    again = setInterval(strike, 600);
  } else {
    clearInterval(again);
    again = undefined;
  }
  shell.setPlaying(again !== undefined);
});
if (synth.where === "browser") {
  const row = "awsedftgyhujk";
  const held = new Map<string, number>();
  addEventListener("keydown", (e) => {
    const i = row.indexOf(e.key.toLowerCase());
    if (i < 0 || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    held.set(e.code, C3 + 12 + i);
    synth.noteOn(C3 + 12 + i, 0.8);
  });
  const up = (code: string) => {
    const n = held.get(code);
    if (n !== undefined) synth.noteOff(n);
    held.delete(code);
  };
  addEventListener("keyup", (e) => up(e.code));
  addEventListener("blur", () => [...held.keys()].forEach(up));
  Object.assign(window, { drawSynth: { synth, drawing, shell } }); // for the tests and the curious
}

const frame = () => {
  requestAnimationFrame(frame);
  shell.setWave(drawing.drawn);
  if (!stale) return;
  stale = false;
  const wave = drawing.effective();
  const [depth, ratio] = [knobs.fmDepth.value, knobs.fmRatio.value];
  const fm = depth > 0.01;
  shell.setPlayedWave(fm ? playedWave(wave, depth, ratio, ratio % 1 ? 2 : 1) : null);
  shell.setHarmonics(drawing.harmView());
  shell.setSidebands(fm ? sidebands(toTable(wave), depth, ratio) : null);
  shell.setPreset(drawing.presetName());
  shell.setUndoRedo(drawing.undoStack.length > 0, drawing.redoStack.length > 0);
};
frame();
