// Map the offline scan to the auto-pitch capture verdict and MCP field names.
import { scanClicks } from "@audiorective/devtools";

/** A frame whose orphan peak exceeds the reference ceiling by more than this (full scale 1.0) is a click. Chosen above the clean-render floor measured on vox.mp3 (0.08 to 0.16), see MCP.md. */
export const CLICK_EXCESS = 0.2;
/** Between this and CLICK_EXCESS the excess is inside the natural variation of a real recording (up to 0.16 on clean vox.mp3 renders; 0.05 on the synthetic test voice): reported, not called a click. */
export const CLICK_SUSPECT = 0.05;

export type ClickVerdict = "none" | "suspect" | "click";

export interface ClickReport {
  /** Largest frame excess over the dry input, full-scale units. */
  excess: number;
  /** Seconds from the start of the analysed signal where it was largest. */
  at_s: number;
  /** Frames over CLICK_EXCESS. */
  frames_over: number;
  frames: number;
  /** Share of frames where the dry input itself is so edgy that a click under CLICK_EXCESS would not show. */
  blind_share: number;
  verdict: ClickVerdict;
}

/** Click report for one capture: the corrected output against the dry input it was made from (`latency` and `spread` in samples). */
export function clickReport(out: Float32Array, dry: Float32Array, sampleRate: number, latency: number, spread: number, skipSec = 0.3): ClickReport {
  // Keep the capture report’s sample-rounded skip.
  const r = scanClicks(out, {
    sampleRate,
    threshold: CLICK_EXCESS,
    startSeconds: Math.round(skipSec * sampleRate) / sampleRate,
    dry: { samples: dry, latencySamples: latency, spreadSamples: spread },
  });
  if (!r.controls.passed) throw new Error("Voice click controls failed.");
  const verdict: ClickVerdict = r.framesAboveThreshold ? "click" : r.peak > CLICK_SUSPECT ? "suspect" : "none";
  return { excess: r.peak, at_s: r.timeSeconds, frames_over: r.framesAboveThreshold, frames: r.frames, blind_share: r.blindShare, verdict };
}
