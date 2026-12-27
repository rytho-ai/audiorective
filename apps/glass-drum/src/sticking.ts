import type { Hit, PieceName } from "./pieces";

export type Hand = "R" | "L";
export type Limb = Hand | "RF" | "LF";
/** A hit and the limb that plays it; null when both hands are already taken at that instant. */
export type Played<T extends Hit = Hit> = T & { limb: Limb | null };

// Where each piece stands from the player's left (+x) to right (-x), in metres. The right hand belongs on the smaller x.
const X: Record<PieceName, number> = {
  kick: -0.14,
  snare: 0.09,
  sidestick: 0.2,
  hat: 0.4,
  open: 0.4,
  pedal: 0.45,
  tomHi: 0.06,
  tomLo: -0.25,
  floor: -0.5,
  crash: 0.42,
  ride: -0.45,
  bell: -0.5,
  sticks: 0.06,
};
const TIMEKEEPERS = new Set<PieceName>(["hat", "open", "ride", "bell", "sticks"]);
const BACKBEAT = new Set<PieceName>(["snare", "sidestick"]);
/** The shortest time in which one hand strikes twice, in seconds. */
export const HAND_GAP = 0.09;
const TOGETHER = 0.02;
const other = (hand: Hand): Hand => (hand === "R" ? "L" : "R");

/** Gives every hit a limb, the way a right-handed drummer would. Pure: the same hits always give the same sticking. */
export function assignLimbs<T extends Hit>(hits: readonly T[]): Played<T>[] {
  const out: Played<T>[] = hits.map((hit) => ({ ...hit, limb: hit.piece === "kick" ? "RF" : hit.piece === "pedal" ? "LF" : null }));
  const hands = out.filter((hit) => hit.piece !== "kick" && hit.piece !== "pedal").sort((a, b) => a.at - b.at);
  const groups: Played<T>[][] = [];
  for (const hit of hands) {
    const last = groups[groups.length - 1];
    if (last && hit.at - last[0]!.at < TOGETHER) last.push(hit);
    else groups.push([hit]);
  }
  const used: Record<Hand, number> = { R: -Infinity, L: -Infinity };
  let previous: { hand: Hand; at: number } = { hand: "L", at: -Infinity };
  let previousSnare: { hand: Hand; at: number } = { hand: "L", at: -Infinity };
  const free = (hand: Hand, at: number) => at - used[hand] >= HAND_GAP - 1e-9;
  const take = (hit: Played<T>, hand: Hand) => {
    hit.limb = hand;
    used[hand] = hit.at;
    previous = { hand, at: hit.at };
    if (hit.piece === "snare") previousSnare = { hand, at: hit.at };
  };
  const fixed = (piece: PieceName): Hand | null => (TIMEKEEPERS.has(piece) ? "R" : BACKBEAT.has(piece) ? "L" : null);
  groups.forEach((group, i) => {
    const [a, b] = [...group].sort((p, q) => q.velocity - p.velocity);
    if (a && b) {
      let right = X[a.piece] <= X[b.piece] ? a : b;
      // the one crossing drummers really do: right hand over the left, to the hi-hat (or the ride) above a backbeat
      if (TIMEKEEPERS.has(a.piece) && BACKBEAT.has(b.piece)) right = a;
      if (TIMEKEEPERS.has(b.piece) && BACKBEAT.has(a.piece)) right = b;
      take(right, "R");
      take(right === a ? b : a, "L");
      return;
    }
    const hit = a!;
    let hand: Hand;
    if (TIMEKEEPERS.has(hit.piece)) hand = "R";
    else if (hit.piece === "snare" && hit.at - previousSnare.at < 0.22) hand = other(previousSnare.hand);
    else if (BACKBEAT.has(hit.piece)) hand = "L";
    else if (hit.at - previous.at < 0.36) hand = other(previous.hand);
    else if (hit.piece === "crash") hand = used.R <= used.L ? "R" : "L";
    else hand = X[hit.piece] > 0 ? "L" : "R";
    // leave a hand for what comes right after
    const next = groups[i + 1];
    if (next && next[0]!.at - hit.at < HAND_GAP && next.length === 1 && fixed(next[0]!.piece) === hand && free(other(hand), hit.at))
      hand = other(hand);
    if (!free(hand, hit.at) && used[other(hand)] < used[hand]) hand = other(hand);
    take(hit, hand);
  });
  return out;
}
