// Public types of the draw-synth shell. API reference: ../../SHELL.md
export type Tool = "pencil" | "fuzz" | "smooth" | "eraser";
export type Mode = "wave" | "harm";
export type KnobName = "fuzz" | "smooth" | "morph" | "release";
export type FaderName = "drive" | "volume" | "tempo" | "echo";
export type StrokePhase = "begin" | "move" | "end";
export type NoticeKind = "error" | "info";

/** Number of points of one drawn cycle. */
export const NP = 256;
/** Number of harmonics shown as spokes. */
export const NH = 32;
/** Step ring size. */
export const NSTEPS = 16;
/** Note slot labels of a step: 0 = off, then C D E G A and the octave C. */
export const NOTE_LABELS = ["", "C", "D", "E", "G", "A", "Ċ"] as const;

/** A pointer on the dish (wave mode) or the strip. `end` repeats the last position. */
export interface WaveStroke {
  /** Increments per gesture; shared with HarmStroke ids. */
  id: number;
  phase: StrokePhase;
  surface: "dish" | "strip";
  /** Phase index 0..255 (one cycle). */
  index: number;
  /** -1..1 */
  value: number;
}
/** A pointer on the dish in harmonics mode. */
export interface HarmStroke {
  id: number;
  phase: StrokePhase;
  /** 1..32 */
  harmonic: number;
  /** 0..1 (linear amplitude, already un-squared from the radius). */
  amplitude: number;
}
export interface StepPress {
  /** 0..15 */
  step: number;
  /** false = primary click (advance the note), true = right click (clear). */
  secondary: boolean;
}

/** What a hand can hold: the arc knobs, the faders and the FM depth. */
export type ControlName = KnobName | FaderName | "fmDepth";
export interface ShellOptions {
  /**
   * `"app"` (default): the 16-step ring, a tempo fader, a margin and a help line round the chassis.
   * `"plugin"`: the window of a plugin, where the DAW has the notes and the tempo. The ring is one octave of keys, an echo fader takes the tempo's place, and the chassis fills the window.
   */
  variant?: "app" | "plugin";
}

/** Event name -> payload. */
export interface ShellEvents {
  /** The centre play button was pressed: the request is "flip it". The display flips only when the engine calls setPlaying. */
  toggle: undefined;
  tool: Tool;
  undo: undefined;
  redo: undefined;
  /** -1 = previous preset, +1 = next. */
  preset: -1 | 1;
  mode: Mode;
  stroke: WaveStroke;
  harmStroke: HarmStroke;
  step: StepPress;
  knob: { name: KnobName; value: number };
  fader: { name: FaderName; value: number };
  /** +1 = next ratio (left click), -1 = previous (right click). */
  fmRatio: -1 | 1;
  /** 0..1 */
  fmDepth: number;
  /** A hand took a control, and let it go. */
  grab: ControlName;
  drop: ControlName;
  /** Plugin variant: a key of the ring, 0 = C to 11 = B, pressed or let go. */
  key: { key: number; on: boolean };
}
export type EventName = keyof ShellEvents;

/** Per step: the note being heard (0 = off, 1..6) and the note waiting for the next bar line. */
export interface StepState {
  heard: number;
  pending: number;
}

export interface ShellState {
  tool: Tool;
  mode: Mode;
  playing: boolean;
  knobs: Record<KnobName, number>;
  faders: Record<FaderName, number>;
  fmDepth: number;
  canUndo: boolean;
  canRedo: boolean;
}

export interface Shell {
  on<E extends EventName>(event: E, handler: (payload: ShellEvents[E]) => void): () => void;
  getState(): ShellState;
  // setters: set the display, never emit
  /** 256 points, -1..1. Copied. Drawn on the dish (wave mode) and as the strip's first line. */
  setWave(points: ArrayLike<number>): void;
  /** What is actually played (e.g. after FM): the strip's second line. null hides it. */
  setPlayedWave(points: ArrayLike<number> | null): void;
  /** 32 amplitudes (index 0 = harmonic 1), 0..1. The harmonics view's spokes. */
  setHarmonics(amps: ArrayLike<number>): void;
  /** 32 FM sideband amplitudes (index 0 = harmonic 1), drawn as thin white spokes. null hides them. */
  setSidebands(amps: ArrayLike<number> | null): void;
  /** 16 steps and the step currently sounding (-1 = none). */
  setRing(steps: ReadonlyArray<StepState>, current: number): void;
  /** Plugin variant: the keys that sound, 0 = C to 11 = B. */
  setKeys(keys: ReadonlySet<number>): void;
  setPlaying(b: boolean): void;
  /** value 0..1 sets the knob; label replaces the number text until the user next moves it. */
  setKnob(name: KnobName, value: number, label?: string): void;
  setFader(name: FaderName, value: number, label?: string): void;
  /** The FM ratio pill text, e.g. "×3". */
  setFmRatio(label: string): void;
  /** 0..1 */
  setFmDepth(v: number): void;
  setPreset(name: string): void;
  setUndoRedo(canUndo: boolean, canRedo: boolean): void;
  setTool(t: Tool): void;
  setMode(m: Mode): void;
  /** The status line text. null restores the idle hint. */
  setStatus(text: string | null): void;
  /** A small banner at the top of the chassis. Empty text hides it. */
  showNotice(kind: NoticeKind, text: string): void;
  clearNotice(): void;
  destroy(): void;
}
