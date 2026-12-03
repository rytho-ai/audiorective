// Platter-only settings (persisted) and the sizes the roll / loop pads use.
import { defineSetting } from "../../core/settings";

export type PadMode = "hotcue" | "roll" | "sampler" | "loop" | "jump";
export const PAD_MODES: readonly PadMode[] = ["hotcue", "roll", "sampler", "loop", "jump"];
const isMode = (v: unknown) => PAD_MODES.includes(v as PadMode);

/** VINYL: the platter pushes and pulls a playing track and scrubs a paused one. Off: only a gentle rim nudge while playing. */
export const vinyl = defineSetting("platter.vinyl", true, (v) => typeof v === "boolean");
/** SLIP: after a scrub or a roll, the position goes back to where it would have been (roll) or to where it was grabbed (scrub). */
export const slip = defineSetting("platter.slip", false, (v) => typeof v === "boolean");
export const padMode = {
  A: defineSetting<PadMode>("platter.mode.A", "hotcue", isMode),
  B: defineSetting<PadMode>("platter.mode.B", "hotcue", isMode),
};

/** the eight JUMP pads: beat jumps in pairs (back, forward), then manual loop IN / OUT */
export const JUMP_PADS = ["back.1", "forward.1", "back.4", "forward.4", "back.16", "forward.16", "loop.in", "loop.out"] as const;

/** beat lengths of the eight ROLL pads */
export const ROLL_BEATS = [0.125, 0.25, 0.5, 1, 2, 4, 8, 16] as const;
export const beatLabel = (n: number) => ({ 0.125: "⅛", 0.25: "¼", 0.5: "½" })[n as 0.125] ?? String(n);
