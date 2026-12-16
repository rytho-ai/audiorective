/**
 * Planar PCM samples, with one equally sized Float32Array per channel. Functions that take it need at least one channel, equal channel lengths,
 * finite samples and a finite positive sample rate; channels that are all empty are valid.
 */
export interface PCMData {
  /** Planar linear PCM, one equal-length Float32Array per channel; samples are not clamped. */
  readonly channels: readonly Float32Array[];
  /** Number of sample frames per second, in hertz. */
  readonly sampleRate: number;
}

/** Options of `pcmFromAudioBuffer`. */
export interface PcmFromAudioBufferOptions {
  /** Default false: the channels share the buffer's memory. True copies each channel, so later writes on either side stay apart. */
  readonly copy?: boolean;
}

/**
 * The planar `PCMData` of a decoded `AudioBuffer` (or anything with `sampleRate`, `numberOfChannels` and `getChannelData`).
 * By default the channels are the buffer's own arrays and nothing is copied; pass `{ copy: true }` to keep the result independent.
 */
export function pcmFromAudioBuffer(
  buffer: Pick<AudioBuffer, "sampleRate" | "numberOfChannels" | "getChannelData">,
  options: PcmFromAudioBufferOptions = {},
): PCMData {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => {
    const samples = buffer.getChannelData(index);
    return options.copy ? new Float32Array(samples) : samples;
  });
  return { sampleRate: buffer.sampleRate, channels };
}
