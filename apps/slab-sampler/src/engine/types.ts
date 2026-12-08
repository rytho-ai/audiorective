export type BankLetter = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J";
export const BANKS: readonly BankLetter[] = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
export type PadMode = "oneshot" | "gate" | "loop";

/** What a pad starts with. `src` names a decoded stem (a slice of it, or all of it) that arrives after boot. */
export interface PadSeed {
  name: string;
  buffer: AudioBuffer | null;
  src?: { stem: string; at?: number; len?: number };
  mode: PadMode;
  latch: boolean;
  /** choke group of the factory kit (the hats); null for none */
  group: string | null;
}

/** One of the 160 pads. */
export interface Pad {
  readonly id: string; // "A-1" .. "J-16"
  readonly index: number; // 0..159
  readonly bank: BankLetter;
  readonly n: number; // 1..16
  name: string;
  buffer: AudioBuffer | null;
  peaks: number[];
  mode: PadMode;
  latch: boolean;
  reverse: boolean;
  /** user mute group 1..8, 0 for none */
  muteGroup: number;
  /** factory choke group (the hats of a drum bank); a user mute group overrides it */
  kitGroup: string | null;
  gain: number; // 0..1
  pitch: number; // semitones
  start: number; // 0..1 of the buffer
  end: number;
  /** the pad holds a sound the user made (skip-back, resample, chop), not its factory one: a project saves its audio */
  custom: boolean;
}

export const padId = (bank: BankLetter, n: number) => `${bank}-${n}`;
