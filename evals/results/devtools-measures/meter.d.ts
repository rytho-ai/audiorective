declare module "@audiorective/analysis/dsp" {
  /** Unscaled rectangular DFT, power-of-two length 2..65536. Bin k is k * sampleRate / length Hz. */
  export function fft(frame: ArrayLike<number>): { readonly real: Float32Array; readonly imag: Float32Array; readonly magnitude: Float32Array };
}
declare module "@audiorective/devtools" {
  /** Both true means the known signal was detected and the negative control was clean. Click controls inject a step into a clean signal. */
  export interface MeasurementControls {
    positive: boolean;
    negative: boolean;
    passed: boolean;
  }
  export interface ToneLevel {
    amplitude: number;
    /** Peak dBFS */ peakDbFS: number;
    controls: MeasurementControls;
  }
  export interface CrossfadeOptions {
    actual: Float32Array;
    oldOnly: Float32Array;
    newOnly: Float32Array;
    sampleRate: number;
    startSample: number;
    durationSamples: number;
    windowSamples?: number;
  }
  export interface CrossfadeResult {
    /** Relative departure from ideal linear crossfade */ dRel: number;
    /** Largest adjacent blend step */ mStep: number;
    change: number;
    briefRatio: number;
    /** dRel > .05 or mStep > .2 */ click: boolean;
    controls: MeasurementControls;
  }
  export interface ScanOptions {
    sampleRate: number;
    /** Full-scale units, default .2 */ threshold?: number;
    startSeconds?: number;
    endSeconds?: number;
    /** Aligned steady renders. Omit for reference-free detection. */ references?: readonly Float32Array[];
    /** Alternative to aligned references. */ dry?: { samples: Float32Array; latencySamples: number; spreadSamples: number };
  }
  export interface ClickScan {
    /** Maximum isolated edge above reference in full-scale units */ peak: number;
    timeSeconds: number;
    framesAboveThreshold: number;
    frames: number;
    blindShare: number;
    perFrame: Float32Array;
    controls: MeasurementControls;
  }
  export function createMeter(options: { sampleRate: number }): {
    /** Exact-frequency Hann projections in request order. */
    measureTones(samples: Float32Array, frequencies: readonly number[]): ToneLevel[];
    analyzeCrossfade(options: Omit<CrossfadeOptions, "sampleRate">): CrossfadeResult;
    /** Isolated edges without periodic twins in 128-sample frames. */
    scanClicks(samples: Float32Array, options?: Omit<ScanOptions, "sampleRate">): ClickScan;
  };
}
