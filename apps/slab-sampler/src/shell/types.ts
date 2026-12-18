export type SkinName = "field" | "gunmetal" | "vintage" | "pearl";
export type ViewName = "angle" | "top" | "front" | "side" | "screen";

export type PadId =
  | "pad1"
  | "pad2"
  | "pad3"
  | "pad4"
  | "pad5"
  | "pad6"
  | "pad7"
  | "pad8"
  | "pad9"
  | "pad10"
  | "pad11"
  | "pad12"
  | "pad13"
  | "pad14"
  | "pad15"
  | "pad16";
export type FunctionPadId = "fxbus" | "latch" | "input" | "subpad";
export type EffectKeyId = "fx1" | "fx2" | "fx3" | "fx4" | "fx5" | "fx6";
/** Bank letter: the five bank keys give A-E, or F-J in the second half. */
export type BankLetter = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J";
export type BankId = "bankA" | "bankB" | "bankC" | "bankD" | "bankE";
export type KeyId =
  | EffectKeyId
  | "patternSelect"
  | "patternEdit"
  | "recSetup"
  | "startEnd"
  | "pitchSpeed"
  | "mark"
  | "del"
  | "rec"
  | "resample"
  | "bpmSync"
  | "gate"
  | "loop"
  | "reverse"
  | "roll"
  | "exit"
  | "copy"
  | "keep"
  | BankId
  | "shift";

/** Every pressable control on the device. */
export type ControlId = PadId | FunctionPadId | KeyId | "encoder";
export type KnobId = "volume" | "ctrl1" | "ctrl2" | "ctrl3";

/** "level" lights a control at a brightness given to `light()` (0..1), for 16-level displays such as 16 velocities. */
export type LightState = "off" | "on" | "blink" | "dim" | "level";

export interface PressInfo {
  /** Pads: from the click position (centre = 1, edge about 0.4). Keys and the encoder: 1. */
  velocity: number;
}

export interface TopScreen {
  pad: string;
  /** Bank letter "A".."J". When set, the bank part of `pad` is replaced by it ("A-1" -> "C-1"); a bare number becomes "C-3". */
  bank?: string;
  bus: string;
  value: string | number;
  /** Header cell 1 (default "P-1"). */
  pattern?: string;
  /** Header cells 4 and 5 (default ["VEL", "DC"]). */
  extra?: [string, string];
}
export interface WaveScreen {
  /** 128 values, 0..1. */
  peaks: number[];
  /** 0..1 across the sample, default 0. */
  start?: number;
  /** 0..1 across the sample, default 1. */
  end?: number;
  /** 0..1, or null/undefined for none. */
  playhead?: number | null;
  pad: string;
  /** Chop markers, 0..1 across the sample. */
  markers?: number[];
  /** Index into `markers` that is drawn selected (default 1 when there are 2 or more, else 0). */
  selected?: number;
  mode?: "startend" | "chop";
  /** The three CTRL labels across the top (default C1:START C2:OFF C3:END, or the MOV/SEL set in chop mode); about 10 characters each. */
  labels?: [string, string, string];
  /** Footer [left box, centre text, right box]; null leaves a slot empty. Default [ENC:ZOOM(1x) | ENC:MOVE in chop, pad, MENU]. */
  footer?: [string | null, string | null, string | null];
}
export interface FxScreen {
  name: string;
  params: [string, string, string];
  values: [string | number, string | number, string | number];
  bus: string;
}
export interface RecScreen {
  bpm: number;
  /** 0..1 */
  progress: number;
  /** Left and right meters, 0..1. */
  level: [number, number];
  /** The big seven-segment word, up to 3 glyphs (default "rEC"; glyphs: 0-9 r E C P t n b A d F G H I J L S U u o y h O M). */
  label?: string;
  /** A short line under the big word (about 24 characters), e.g. "PRESS PAD TO SAVE". The word shrinks to make room. */
  hint?: string;
}
export interface StepScreen {
  steps: boolean[];
  /** The playhead (a triangle above the step). Alias of `playhead`; `playhead` wins when both are set. */
  current?: number | null;
  /** The playhead: the step that is sounding now. */
  playhead?: number | null;
  /** The edit cursor (an outline around the step). Shown together with the playhead. */
  cursor?: number | null;
  /** Per-step velocity 0..1 (16 values); drawn as small bars under the steps that are on. Replaces the beat numbers. */
  velocity?: number[];
  /** Current bar (1-based) and number of bars, for patterns longer than one bar. Shown in the footer when `pages` > 1. */
  page?: number;
  pages?: number;
  /** Swing in percent, shown in the footer. */
  swing: number;
  pattern: string;
}

export interface SkipbackScreen {
  /** Length of the history window in seconds. */
  seconds: number;
  /** 128 values, 0..1, oldest on the left. */
  peaks: number[];
  /** A marked point, 0..1 across the window (dotted line with an M box). */
  mark?: number | null;
  /** A selected region [from, to], 0..1 (drawn inverted). */
  selection?: [number, number] | null;
  /** Footer centre label (default "SKIP"). */
  label?: string;
  /** Footer [left box, centre text, right box]; null leaves a slot empty. Default ["REC:SAVE", label, "EXIT"]. */
  footer?: [string | null, string | null, string | null];
}
export interface BusScreen {
  /** The four buses. `effect` is truncated to 6 characters. */
  buses: { name: string; effect: string; on: boolean }[];
  routing: "serial" | "parallel";
  /** Index of the selected bus (drawn inverted). */
  selected: number;
  /** Sidechain source, shown in the footer. */
  sidechain?: string | null;
  mute?: boolean;
}
export interface ChainScreen {
  /** Up to 16 pattern names ("" = empty slot), in a 4 x 4 grid row by row. */
  patterns: string[];
  /** Playing pattern (inverted cell). */
  current: number;
  /** Queued pattern (double outline). */
  queued?: number | null;
  /** When a queued pattern starts: at the end of the bar, or now. */
  mode: "bar" | "now";
}
export interface MenuScreen {
  title: string;
  items: string[];
  selected: number;
}
export interface BankScreen {
  /** "A".."J" */
  bank: string;
}

export interface Screen {
  top(o: TopScreen): void;
  wave(o: WaveScreen): void;
  fx(o: FxScreen): void;
  rec(o: RecScreen): void;
  step(o: StepScreen): void;
  skipback(o: SkipbackScreen): void;
  bus(o: BusScreen): void;
  chain(o: ChainScreen): void;
  menu(o: MenuScreen): void;
  bank(o: BankScreen): void;
  popup(text: string, ms?: number): void;
}

export interface Shell {
  on(ev: "press" | "release", fn: (id: ControlId, info: PressInfo) => void): () => void;
  /** A bank was selected (bank key, shift + bank key, pressing the lit bank key again, or `[` `]`). Fires after the raw `press` of the bank key. */
  on(ev: "bank", fn: (bank: BankLetter) => void): () => void;
  on(ev: "knob", fn: (id: KnobId, value: number) => void): () => void;
  on(ev: "encoder", fn: (delta: number) => void): () => void;
  controlBounds(id: ControlId): DOMRect | null;
  screen: Screen;
  /** `level` (0..1) is used with state "level". */
  light(id: ControlId, state: LightState, color?: string, level?: number): void;
  /**
   * Sets the current bank: lights its bank key (orange for A-E, blue for F-J; the other four keys dim in the same colour)
   * and, when the current `screen.top` carries a `bank`, shows the new one there. Does not emit `bank`.
   */
  setBank(bank: BankLetter): void;
  setKnob(id: KnobId, value: number): void;
  setSkin(skin: SkinName): void;
  view(name: ViewName): void;
  destroy(): void;
}

export interface ShellOptions {
  skin?: SkinName;
  /** Starting camera view (default "angle"). */
  view?: ViewName;
}
