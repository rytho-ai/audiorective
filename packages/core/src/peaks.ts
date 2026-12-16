import type { PCMData } from "./pcm";

/**
 * Extrema and RMS across all channels in fixed source-frame bins. Empty input gives empty `min`, `max` and `rms` arrays and a duration of zero.
 * The fields are readonly, but that does not freeze the typed-array elements, so treat a shared summary as read-only.
 */
export interface PeakSummary {
  /** Lowest linear sample value across all channels in each source-frame bucket. */
  readonly min: Float32Array;
  /** Highest linear sample value across all channels in each source-frame bucket. */
  readonly max: Float32Array;
  /** Root-mean-square of every sample of every channel in each source-frame bucket (linear, 0 or more, never above `max(|min|, |max|)`). Draw it as a second, inner band inside the min/max envelope: the extrema of a loud master sit near full scale in every bin and draw as a flat wall, while the RMS keeps the shape (a sine reads 0.707 of its peak, a full-scale square 1). */
  readonly rms: Float32Array;
  /** Source sample-frame rate in hertz. */
  readonly sampleRate: number;
  /** Total source sample frames per channel. */
  readonly frameCount: number;
  /** Positive number of source sample frames represented by each bucket. */
  readonly framesPerPeak: number;
  /** Source duration in seconds, frameCount / sampleRate. */
  readonly duration: number;
}

/**
 * Summarize PCM without changing its samples or normalizing their amplitudes.
 * `framesPerPeak` counts source frames per bin (default 128) and must be a positive safe integer.
 * Each bin merges the true minimum and maximum across all supplied channels (channels are not summed) and holds their root-mean-square.
 * It preserves DC offsets and amplitudes outside ±1, with no clipping, zero-baseline expansion or display normalization.
 * It creates `Math.ceil(frameCount / framesPerPeak)` bins, including the full final partial bin, and never changes the source arrays.
 * Pure: it imports no audio runtime, so it runs in browsers, Node.js and workers.
 */
export function summarizePeaks(pcm: PCMData, options: { framesPerPeak?: number } = {}): PeakSummary {
  const { channels, sampleRate } = pcm;
  const framesPerPeak = options.framesPerPeak === undefined ? 128 : options.framesPerPeak;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError("summarizePeaks: sampleRate must be a finite positive number");
  }
  if (!Number.isSafeInteger(framesPerPeak) || framesPerPeak < 1) {
    throw new RangeError("summarizePeaks: framesPerPeak must be a positive safe integer");
  }
  if (channels.length === 0) {
    throw new RangeError("summarizePeaks: at least one channel is required");
  }
  for (const channel of channels) {
    if (!(channel instanceof Float32Array)) {
      throw new TypeError("summarizePeaks: every channel must be a Float32Array");
    }
  }
  const frameCount = channels[0].length;
  for (const channel of channels) {
    if (channel.length !== frameCount) {
      throw new RangeError("summarizePeaks: channels must have equal frame counts");
    }
  }

  const peakCount = Math.ceil(frameCount / framesPerPeak);
  const min = new Float32Array(peakCount);
  const max = new Float32Array(peakCount);
  const rms = new Float32Array(peakCount);
  for (let peak = 0; peak < peakCount; peak++) {
    const start = peak * framesPerPeak;
    const end = Math.min(start + framesPerPeak, frameCount);
    let low = Infinity;
    let high = -Infinity;
    let energy = 0;
    for (const channel of channels) {
      for (let frame = start; frame < end; frame++) {
        const sample = channel[frame];
        if (!Number.isFinite(sample)) {
          throw new RangeError("summarizePeaks: samples must be finite numbers");
        }
        low = Math.min(low, sample);
        high = Math.max(high, sample);
        energy += sample * sample;
      }
    }
    min[peak] = low;
    max[peak] = high;
    rms[peak] = Math.sqrt(energy / ((end - start) * channels.length));
  }
  return { min, max, rms, sampleRate, frameCount, framesPerPeak, duration: frameCount / sampleRate };
}

/**
 * The half-open `[startFrame, endFrame)` range of a bin and its `startTime` and `endTime` in seconds, relative to the supplied PCM
 * (including a channel made with `subarray`). The final range ends at `frameCount`, because the last bin is usually short and hand-written
 * index arithmetic gets that clamp wrong. `index` must identify an existing bin.
 * Source offsets, source-to-output edit mapping, cache lifetime and rendering density belong to the caller.
 */
export function peakFrameRange(
  summary: PeakSummary,
  index: number,
): {
  startFrame: number;
  endFrame: number;
  startTime: number;
  endTime: number;
} {
  if (!Number.isSafeInteger(index) || index < 0 || index >= summary.min.length) {
    throw new RangeError("peakFrameRange: index must identify an existing peak");
  }
  const startFrame = index * summary.framesPerPeak;
  const endFrame = Math.min(startFrame + summary.framesPerPeak, summary.frameCount);
  return {
    startFrame,
    endFrame,
    startTime: startFrame / summary.sampleRate,
    endTime: endFrame / summary.sampleRate,
  };
}
