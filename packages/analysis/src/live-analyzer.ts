import { AudioProcessor } from "@audiorective/core";

export interface LiveAnalyzerOptions {
  /** FFT window size (power of two, 32–32768). Default 2048. */
  fftSize?: number;
  /** 0–1 time-averaging of frequency data. Default 0.8. */
  smoothingTimeConstant?: number;
  /** Lower bound of the dB range mapped onto byte frequency data. */
  minDecibels?: number;
  /** Upper bound of the dB range mapped onto byte frequency data. */
  maxDecibels?: number;
}

/**
 * A pass-through tap that exposes the realtime spectrum and waveform of audio
 * flowing through it. Wrap any node by wiring `source → analyser.input` and
 * `analyser.output → destination`.
 *
 * LiveAnalyzer data is **not reactive** — it changes every audio frame with no
 * signal to subscribe to. Poll it from your render loop (`app.ticker`,
 * `requestAnimationFrame`, `useFrame`), not from an `effect()` or `useValue()`.
 *
 * ```ts
 * const analyser = new LiveAnalyzer(ctx, { fftSize: 256 });
 * synth.output.connect(analyser.input);
 * analyser.output.connect(ctx.destination);
 *
 * const bins = analyser.createFrequencyBuffer();
 * // each frame:
 * analyser.readFrequencies(bins); // bins[i] = 0–255
 * ```
 */
export class LiveAnalyzer extends AudioProcessor {
  /** The underlying `AnalyserNode`, for `getByteFrequencyData` and the other native readers; it is both `input` and `output`. */
  readonly node: AnalyserNode;

  constructor(context: BaseAudioContext, options: LiveAnalyzerOptions = {}) {
    const node = new AnalyserNode(context, {
      fftSize: options.fftSize ?? 2048,
      smoothingTimeConstant: options.smoothingTimeConstant ?? 0.8,
      ...(options.minDecibels !== undefined ? { minDecibels: options.minDecibels } : {}),
      ...(options.maxDecibels !== undefined ? { maxDecibels: options.maxDecibels } : {}),
    });
    super(context, () => ({}));
    this.node = node;
  }

  override get input(): AudioNode {
    return this.node;
  }

  get output(): AudioNode {
    return this.node;
  }

  /** Number of frequency bins (`fftSize / 2`) — the length of a frequency buffer. */
  get binCount(): number {
    return this.node.frequencyBinCount;
  }

  /** FFT window size — the length of a waveform buffer. */
  get fftSize(): number {
    return this.node.fftSize;
  }

  /** Allocate a byte buffer sized for {@link readFrequencies}. */
  createFrequencyBuffer(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.node.frequencyBinCount);
  }

  /** Allocate a byte buffer sized for {@link readWaveform}. */
  createWaveformBuffer(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.node.fftSize);
  }

  /** Fill `out` with per-bin frequency magnitudes (0–255). `out` may be typed `Uint8Array` (a field, a parameter); a view of a `SharedArrayBuffer` is refused by the browser. Poll once per frame. */
  readFrequencies(out: Uint8Array<ArrayBufferLike>): void {
    this.node.getByteFrequencyData(out as Uint8Array<ArrayBuffer>);
  }

  /** Fill `out` with the time-domain waveform (0–255, 128 = silence). Poll once per frame. */
  readWaveform(out: Uint8Array<ArrayBufferLike>): void {
    this.node.getByteTimeDomainData(out as Uint8Array<ArrayBuffer>);
  }

  /** Allocate a float buffer sized for {@link readFrequenciesDb}. */
  createFloatFrequencyBuffer(): Float32Array<ArrayBuffer> {
    return new Float32Array(this.node.frequencyBinCount);
  }

  /**
   * Fill `out` with the per-bin magnitudes in decibels (`getFloatFrequencyData`): unclamped, so a silent bin reads `-Infinity` and `minDecibels` /
   * `maxDecibels` do not apply, the form for a spectrum plot or a peak search. Smoothed over time by `smoothingTimeConstant`. Poll once per frame.
   */
  readFrequenciesDb(out: Float32Array<ArrayBufferLike>): void {
    this.node.getFloatFrequencyData(out as Float32Array<ArrayBuffer>);
  }

  /** Allocate a float buffer sized for {@link readFloatWaveform}. */
  createFloatWaveformBuffer(): Float32Array<ArrayBuffer> {
    return new Float32Array(this.node.fftSize);
  }

  /** Fill `out` with the time-domain waveform as floats (-1..1 for in-range audio, 0 = silence), the form level meters and peak readouts need. Poll once per frame. */
  readFloatWaveform(out: Float32Array<ArrayBufferLike>): void {
    this.node.getFloatTimeDomainData(out as Float32Array<ArrayBuffer>);
  }

  override dispose(): void {
    super.dispose();
    this.node.disconnect();
  }
}
