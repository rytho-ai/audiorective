import { resamplePCM } from "@audiorective/core";
import type { ProjectAudio } from "./model";

/** A point of a stretch's time map in frames of the clip's rate: a source frame and the output frame it lands on. */
export type FrameKnot = Readonly<{
  /** Position in sample frames per channel from the source window start. */
  sourceFrame: number;
  /** Corresponding position in sample frames per channel from the stretched output start. */
  outputFrame: number;
}>;

/** `length` samples read evenly from `source` with 4-point cubic interpolation, the first at its start. Many times faster than `resamplePCM`, and at least as clean as a buffer source at another rate. */
function readCubic(source: Float32Array, length: number, out: Float32Array, at: number): void {
  const step = source.length / length;
  const last = source.length - 1;
  for (let i = 0; i < length; i++) {
    const position = i * step;
    const n = Math.floor(position);
    const t = position - n;
    const y1 = source[n];
    const y0 = source[n > 0 ? n - 1 : 0];
    const y2 = source[n < last ? n + 1 : last];
    const y3 = source[n + 1 < last ? n + 2 : last];
    out[at + i] = y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
  }
}

/**
 * The audio of a time-stretched clip made by varispeed: every segment between two knots is resampled to the length it has on the timeline, so
 * the clip has the right length and every knot lands on its frame, and the pitch moves with the speed. `knots` run from `(0, 0)` to
 * `(source frames, output frames)`. Pure, exactly `outputFrame` frames at the source's rate. `"fast"` interpolates, for an edit that must not hold up the page;
 * `"clean"` uses core `resamplePCM`.
 */
export function varispeedAudio(source: ProjectAudio, knots: readonly FrameKnot[], quality: "clean" | "fast" = "clean"): ProjectAudio {
  const rate = source.sampleRate;
  const outputFrames = knots[knots.length - 1].outputFrame;
  const channels = source.channels.map(() => new Float32Array(outputFrames));
  for (let k = 1; k < knots.length; k++) {
    const [a, b] = [knots[k - 1], knots[k]];
    const input = b.sourceFrame - a.sourceFrame;
    const output = b.outputFrame - a.outputFrame;
    if (quality === "fast" && input !== output) {
      source.channels.forEach((channel, c) => readCubic(channel.subarray(a.sourceFrame, b.sourceFrame), output, channels[c], a.outputFrame));
      continue;
    }
    const part = { sampleRate: rate, channels: source.channels.map((channel) => channel.subarray(a.sourceFrame, b.sourceFrame)) };
    // Read at `rate * input / output` and play at `rate`: the segment lasts `output` frames.
    const done = input === output ? part : resamplePCM({ ...part, sampleRate: (rate * input) / output }, rate);
    done.channels.forEach((channel, c) => channels[c].set(channel.subarray(0, output), a.outputFrame));
  }
  return { sampleRate: rate, channels };
}
