// Public types of the auto-pitch shell. API reference: ../../SHELL.md
export type Source = "mic" | "test" | "vox";
export type Scale = "chromatic" | "major" | "minor";
export type MessageKind = "denied" | "no-device" | "unplugged" | "error" | "info";

/** Event name -> payload. `stop` carries no payload. */
export interface ShellEvents {
  source: Source;
  stop: undefined;
  /** Tonic pitch class, 0 = C .. 11 = B. */
  key: number;
  scale: Scale;
  /** Correction time in ms. 0 = instant (robotic). Otherwise 13..480 from the knob. */
  speed: number;
  /** Dry/wet, 0 = all dry, 1 = all corrected. */
  mix: number;
  bypass: boolean;
}
export type EventName = keyof ShellEvents;

export interface PitchFrame {
  /** Seconds on any monotonic clock the engine picks (audio clock is fine); must be the same clock every call. */
  time: number;
  /** Detected pitch as fractional MIDI note (69 = A4), or null when unvoiced. */
  detectedMidi: number | null;
  /** Where the corrected voice is aimed, fractional MIDI note, or null. */
  targetMidi: number | null;
}

export interface NoteInfo {
  detectedMidi: number;
  /** Detected minus target, in cents. Positive = sharp. */
  cents: number;
  /** The scale note the voice is being pulled to (integer MIDI). */
  targetMidi: number;
}

export interface Needles {
  /** Cents off the nearest scale note before correction (signed), or null. */
  raw: number | null;
  /** Same, measured on the output after correction, or null. */
  corrected: number | null;
}

export interface ErrorStat {
  median: number | null;
  p90: number | null;
}
export interface LatencyPart {
  label: string;
  /** null = the platform cannot tell; shown as an em dash. */
  ms: number | null;
}
export interface Numbers {
  before: ErrorStat;
  after: ErrorStat;
  latency: {
    /** null = not measured yet. */
    totalMs: number | null;
    parts: LatencyPart[];
    /** Optional longer explanation shown in the the latency details card. */
    detail?: string;
  };
}

export interface ShellState {
  source: Source | null;
  key: number;
  scale: Scale;
  speedMs: number;
  mix: number;
  bypass: boolean;
  running: boolean;
}

export interface Shell {
  on<E extends EventName>(event: E, handler: (payload: ShellEvents[E]) => void): () => void;
  getState(): ShellState;
  // setters: set the visual state, never emit
  setSource(s: Source | null): void;
  setKey(pc: number): void;
  setScale(s: Scale): void;
  setSpeed(ms: number): void;
  setMix(v: number): void;
  setBypass(b: boolean): void;
  // live data in
  pushPitch(f: PitchFrame): void;
  clearPitch(): void;
  setNote(n: NoteInfo | null): void;
  setNeedles(n: Needles): void;
  setNumbers(n: Partial<Numbers>): void;
  setRunning(b: boolean): void;
  setInputLevel(v: number): void;
  showMessage(kind: MessageKind, text: string): void;
  clearMessage(): void;
  setStageRange(lowMidi: number, highMidi: number): void;
  /** Back to following the voice automatically. */
  setStageAuto(): void;
  setFootnote(text: string | null): void;
  destroy(): void;
}
