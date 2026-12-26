/** Where the strings, the frets and the wood of the studio guitar are, in the guitar group's own units (the polished face looks to +z). */
export const NUT_X = -10.25;
export const SCALE_LENGTH = 11.45;
export const BRIDGE_X = 1.2;
/** The height of the strings above the face. */
export const STRING_Z = 0.49;
/** Metres in one unit: the scale length is then 648 mm. */
export const UNIT = 0.0566;
export const fretX = (n: number) => NUT_X + SCALE_LENGTH * (1 - Math.pow(2, -n / 12));
/** String 0 is the low E, on top: the player is left handed. */
export const stringY = (s: number) => 3.795 - s * 0.151;
export const stringRadius = (s: number) => 0.006 + (5 - s) * 0.0012;
/** Just behind the fret, where a finger presses. */
export const behind = (fret: number) => fretX(fret) - 0.3 * (fretX(fret) - fretX(fret - 1));

/** The top of the fingerboard and of the fret wires, and where the board ends: just past the last fret, over the body. */
export const FRETS = 22;
export const BOARD_Z = 0.42;
export const FRET_Z = 0.444;
export const BOARD_END = -1.93;
/** The two edges of the neck, its middle, and its back. */
export const NECK_LOW = 2.91;
export const NECK_HIGH = 3.93;
export const NECK_MID = 3.42;
export const NECK_BACK = -0.12;
/** The face of the headstock, a little below the fingerboard. */
export const HEAD_Z = 0.25;
/** Where the neck begins, at the headstock. */
export const NECK_START = -10.34;
/** Where the neck goes into the body; from here on only the fingerboard runs on over it. */
export const NECK_END = -3;
/** Where the pad of a finger is that holds a string down: the string is then on its fret, and the skin on the string. */
export const PRESS_Z = 0.465;

/** The neck cut across, from its low edge round the back to its high edge: straight sides, then rounded. */
const SIDE_Z = 0.16;
export const neckBack = Array.from({ length: 25 }, (_, i): [y: number, z: number] => {
  const a = (Math.PI * i) / 24,
    c = Math.cos(a),
    round = 2 / 2.5;
  const half = (NECK_HIGH - NECK_LOW) / 2;
  return [NECK_MID - half * Math.sign(c) * Math.abs(c) ** round, SIDE_Z + (NECK_BACK - SIDE_Z) * Math.sin(a) ** round];
});

/** How far back the neck is at height `y`. */
export function backAt(y: number): number {
  const i = neckBack.findIndex(([at]) => at >= y);
  if (i <= 0) return SIDE_Z;
  const [y0, z0] = neckBack[i - 1]!,
    [y1, z1] = neckBack[i]!;
  return z0 + ((z1 - z0) * (y - y0)) / (y1 - y0 || 1);
}

/** The pickup by the neck, and how far the one that moves goes: from beside it to the bridge. */
export const NECK_PICKUP = -1.53;
export const PICKUP_WIDE = 0.72;
export const pickupX = (place: number) => -0.77 + 1.24 * Math.min(1, Math.max(0, place));
/** How high a pickup stands, with its pole pieces, and the plate it is set in. */
export const PICKUP_Z = 0.45;
export const GUARD_Z = 0.285;
