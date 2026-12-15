/** Public types of the rhythm-game shell. See ../../SHELL.md. */

export type Layout = "drum" | "highway";
export type Theme = "night" | "paper";
export type NoteId = number | string;
export type Phase = "start" | "calibrate" | "play" | "paused" | "results";

/** Drum line note. `time` is in seconds on the clock the engine passes to `draw()`. */
export interface DrumNote {
  id: NoteId;
  time: number;
  /** `centre` = drum head (keys F / J), `rim` = drum rim (keys D / K). */
  type: "centre" | "rim";
  /** A big note asks for both keys of its type (F+J or D+K). Drawn larger with a label. */
  big?: boolean;
}

/** Highway note. `lane` 0..4 maps to keys D F J K L. `duration` > 0 makes it a hold. */
export interface HighwayNote {
  id: NoteId;
  time: number;
  lane: number;
  /** Seconds the key must stay down after `time`. Omitted or 0 = a tap. */
  duration?: number;
}

export type Judgment = {
  kind: "perfect" | "good" | "miss" | "wrong";
  /** Signed offset in ms: negative = early, positive = late. `null`/omitted for miss or wrong. */
  offsetMs?: number | null;
  /** Override of the label (used by `wrong`, e.g. "Use F / J"). */
  text?: string;
};

export interface HitFxOptions {
  /** Particle amount: `perfect` (default) draws more than `good`. */
  kind?: "perfect" | "good";
  /** Drum only: a big note, bigger burst and shake. */
  big?: boolean;
}

export interface KeyOptions {
  /** Drum only: the press is part of a big note (bigger drum squash). */
  big?: boolean;
}

export interface Results {
  perfect: number;
  good: number;
  miss: number;
  maxCombo: number;
  /** One entry per hit, signed ms (negative = early). Drives the histogram, mean and spread. */
  offsetsMs: number[];
  /** Optional, shown when present. */
  score?: number;
}

export interface CalibrationResult {
  medianMs: number;
  spreadMs: number;
  /** `false` when the platform clock moved while the taps were made: the card then asks for a retry and applies only on an explicit override. Omitted = no verdict (treated as stable). */
  stable?: boolean;
  /** Why the run was called unstable, shown on the card. */
  reason?: string;
  /** Only on `calibrate:apply` / `visual-calibrate:apply`: the player applied an unstable result with Apply anyway. */
  forced?: boolean;
}

export interface ReadoutRow {
  label: string;
  value: string;
}

export interface NotePos {
  id: NoteId;
  layout: Layout;
  /** Centre of the note, CSS px in the viewport. */
  x: number;
  y: number;
  /** Centre of the strike target this note belongs to (drum: the drum; highway: the lane at the strike line). */
  targetX: number;
  targetY: number;
  /** Distance from the target in px; 0 at `now === note.time`. */
  errPx: number;
  /** false when the note is outside the drawn range at `now` (position is still computed). */
  inRange: boolean;
}

export interface ShellState {
  layout: Layout;
  theme: Theme;
  phase: Phase;
  paused: boolean;
}

export interface ShellEvents {
  start: { layout: Layout; theme: Theme };
  pause: Record<string, never>;
  resume: Record<string, never>;
  restart: Record<string, never>;
  /** The results or pause screen's Main menu. The shell shows the start screen. */
  menu: Record<string, never>;
  layout: { layout: Layout };
  theme: { theme: Theme };
  "calibrate:start": Record<string, never>;
  "calibrate:apply": CalibrationResult;
  "calibrate:retry": Record<string, never>;
  "calibrate:cancel": Record<string, never>;
  "visual-calibrate:start": Record<string, never>;
  "visual-calibrate:apply": CalibrationResult;
  "visual-calibrate:retry": Record<string, never>;
  "visual-calibrate:cancel": Record<string, never>;
}

export type EventName = keyof ShellEvents;

export interface Shell {
  on<E extends EventName>(event: E, handler: (payload: ShellEvents[E]) => void): () => void;
  getState(): ShellState;
  destroy(): void;

  setLayout(layout: Layout): void;
  setTheme(theme: Theme): void;

  setChart(notes: DrumNote[] | HighwayNote[], layout?: Layout): void;
  setTempo(bpm: number, firstBeatTime: number): void;
  draw(nowSeconds: number): void;
  markNote(id: NoteId, state: "hit" | "miss"): void;
  debugNoteScreenPos(id: NoteId, nowSeconds: number, layout?: Layout): NotePos | null;

  showJudgment(j: Judgment): void;
  setCombo(n: number): void;
  setScore(n: number): void;
  setProgress(p: number): void;
  setCountdown(text: string | null): void;
  hitFx(laneOrType: number | "centre" | "rim", opts?: HitFxOptions): void;
  keyDown(keyId: string, opts?: KeyOptions): void;
  keyUp(keyId: string): void;
  setEnergy(level: number, active: boolean): void;
  reset(): void;

  showStart(): void;
  setPaused(paused: boolean): void;
  showResults(r: Results): void;

  setCalibrationStatus(text: string): void;
  calibrationTap(index: number, offsetMs: number): void;
  calibrationResult(r: CalibrationResult): void;
  visualFlashAt(timeSeconds: number): void;

  setReadout(rows: ReadoutRow[]): void;
}
