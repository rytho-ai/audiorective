import type { Gallery } from "./types";

const DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Readout strings for the visitor pose: you "x 1.20 · z -0.80", facing "35° NE". */
export function formatPose(g: Gallery): { you: string; facing: string } {
  const p = g.pose();
  const sign = (n: number) => (n < 0 ? "-" : "") + Math.abs(n).toFixed(2);
  return {
    you: `x ${sign(p.x)} · z ${sign(p.z)}`,
    facing: `${Math.round(p.heading) % 360}° ${DIRS[Math.round(p.heading / 45) % 8]}`,
  };
}
