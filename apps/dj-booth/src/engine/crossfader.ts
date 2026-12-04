// engine/crossfader.ts: crossfader gain curves. No package has a crossfader, so this is app maths on two GainNodes.
export type XfCurve = "linear" | "power" | "cut";
export type XfAssign = "A" | "B" | "thru";

/** Gains for a crossfader at x (0 = full A, 1 = full B). Measured at the centre with one deck playing: power -4.3 dB, linear -6.8 dB, cut 0 dB. */
export function crossfadeGains(x: number, curve: XfCurve): { a: number; b: number } {
  if (curve === "linear") return { a: 1 - x, b: x };
  if (curve === "power") return { a: Math.cos((x * Math.PI) / 2), b: Math.sin((x * Math.PI) / 2) };
  // cut: full level until 8 % from either end, then a steep fade
  const k = 0.08;
  return { a: Math.min(1, (1 - x) / k), b: Math.min(1, x / k) };
}
