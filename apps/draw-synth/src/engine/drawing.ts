// The cycle under the pen: brushes, harmonics, presets, smoothing, undo. No audio: whoever plays it is told through `changed`.
import type { HarmStroke, WaveStroke } from "../shell";
import { Brush, PRESETS, type Tool, harmonics, setHarmonic, smoothAll } from "./wave";

export const RATIOS = [0.5, 1, 1.5, 2, 3, 3.5, 4, 7]; // FM: modulator frequency / note frequency
export const releaseOf = (v: number) => 0.06 + v * 1.1; // the Release knob, in seconds
export const START_PRESET = 2; // Saw: the wave the synth starts with

export abstract class Drawing {
  drawn: Float32Array = PRESETS[START_PRESET].make();
  preset = START_PRESET;
  edited = false;
  tool: Tool = "pencil";
  knobs = { fuzz: 0.7, smooth: 0.25 };
  undoStack: { w: Float32Array; preset: number; edited: boolean }[] = [];
  redoStack: { w: Float32Array; preset: number; edited: boolean }[] = [];
  private brush = new Brush("pencil", 0.7);
  private gesture: { id: number; harmLast?: number } | null = null;
  private phaseMem = new Float32Array(32);

  /** The played wave is another one now. */
  protected abstract changed(): void;

  /** The cycle that is heard: the drawn one after smoothing. */
  effective(): Float32Array {
    return smoothAll(this.drawn, this.knobs.smooth);
  }
  harmView(): Float32Array {
    return harmonics(this.effective()).amp;
  }
  presetName() {
    return PRESETS[this.preset].name + (this.edited ? " *" : "");
  }

  private snapshot() {
    this.undoStack.push({ w: new Float32Array(this.drawn), preset: this.preset, edited: this.edited });
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  private restore(s: { w: Float32Array; preset: number; edited: boolean }) {
    this.drawn = new Float32Array(s.w);
    this.preset = s.preset;
    this.edited = s.edited;
    this.changed();
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push({ w: new Float32Array(this.drawn), preset: this.preset, edited: this.edited });
    this.restore(s);
  }
  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push({ w: new Float32Array(this.drawn), preset: this.preset, edited: this.edited });
    this.restore(s);
  }
  stepPreset(d: -1 | 1) {
    this.setPreset((this.preset + d + PRESETS.length) % PRESETS.length);
  }
  setPreset(i: number) {
    this.snapshot();
    this.preset = i;
    this.drawn = PRESETS[i].make();
    this.edited = false;
    this.changed();
  }
  /** Replace the drawn cycle with `points` (one undo step); the preset pill then shows it as edited. */
  setPoints(points: Float32Array) {
    this.snapshot();
    this.drawn = new Float32Array(points);
    this.edited = true;
    this.changed();
  }

  // ---- drawing -------------------------------------------------------------------------------------------------
  stroke(s: WaveStroke) {
    if (s.phase === "begin") {
      this.snapshot();
      this.gesture = { id: s.id };
      this.brush = new Brush(this.tool, this.knobs.fuzz);
    }
    if (s.phase !== "end") {
      this.brush.apply(this.drawn, s.index, s.value);
      this.edited = true;
      this.changed();
    } else {
      this.gesture = null;
    }
  }
  harmStroke(s: HarmStroke) {
    if (s.phase === "begin") {
      this.snapshot();
      this.gesture = { id: s.id };
    }
    if (s.phase !== "end") {
      const from = this.gesture?.harmLast ?? s.harmonic;
      const lo = Math.min(from, s.harmonic),
        hi = Math.max(from, s.harmonic);
      for (let h = lo; h <= hi; h++) this.setHarm(h, s.amplitude);
      if (this.gesture) this.gesture.harmLast = s.harmonic;
      this.edited = true;
      this.changed();
    } else this.gesture = null;
  }
  /** Set the harmonic of the *heard* cycle (after 抹平): the drawn cycle is scaled by the smoothing gain's inverse. */
  setHarm(h: number, amp: number) {
    const kc = 2 + 62 * (1 - this.knobs.smooth) ** 2;
    const g = this.knobs.smooth <= 0.001 ? 1 : 1 / (1 + (h / kc) ** 4);
    const cur = harmonics(this.drawn);
    if (cur.amp[h - 1] > 0.01) this.phaseMem[h - 1] = cur.phase[h - 1];
    this.drawn = setHarmonic(this.drawn, h, amp / g, this.phaseMem[h - 1]);
  }
}
