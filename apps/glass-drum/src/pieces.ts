/** Every place a stick or a foot can sound. */
export type PieceName =
  | "kick"
  | "snare"
  | "sidestick"
  | "hat"
  | "open"
  | "pedal"
  | "tomHi"
  | "tomLo"
  | "floor"
  | "crash"
  | "ride"
  | "bell"
  | "sticks";

/** General MIDI percussion numbers the app writes (the kernel also accepts their usual aliases). */
export const GM: Record<PieceName, number> = {
  kick: 36,
  snare: 38,
  sidestick: 37,
  hat: 42,
  open: 46,
  pedal: 44,
  tomHi: 50,
  tomLo: 45,
  floor: 41,
  crash: 49,
  ride: 51,
  bell: 53,
  sticks: 31,
};

export interface Hit {
  /** Seconds on the song (or live) clock at which the piece is struck. */
  at: number;
  piece: PieceName;
  /** 0..1 */
  velocity: number;
  /** 0 centre, 1 rim; undefined is the piece's usual place. */
  spot?: number;
}
