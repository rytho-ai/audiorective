// The granular tests use a stricter limit than the live voice capture.
import { scanClicks } from "@audiorective/devtools";

export const CLICK_THRESHOLD = 0.1;

export function measureClicks(samples: Float32Array, sampleRate: number, startSeconds: number) {
  const result = scanClicks(samples, { sampleRate, startSeconds, threshold: CLICK_THRESHOLD });
  if (!result.controls.passed) throw new Error("Granular click controls failed.");
  return { peak: result.peak, at: result.peak ? result.timeSeconds : 0 };
}
