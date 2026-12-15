/** One change to a Signalsmith Stretch node's time map. Every field is optional; an omitted field keeps its previous value. */
export interface StretchSchedule {
  /** AudioContext time at which the change is heard (the node compensates its own latency). Default: now. */
  output?: number;
  /** `false` outputs silence (after the stretcher's tail); `true` plays. */
  active?: boolean;
  /** Source seconds heard at `output`. Omit to continue from where the previous segment had reached. */
  input?: number;
  /** Playback rate; 1 is original speed. Zero freezes the frame and a negative rate plays backwards. */
  rate?: number;
  /** Pitch shift in semitones. */
  semitones?: number;
  /** Frequency in Hz below which the stretcher preserves tonal structure. */
  tonalityHz?: number;
  /** Formant shift in semitones. */
  formantSemitones?: number;
  /** Compensate formants for the pitch shift. */
  formantCompensation?: boolean;
  /** Base frequency in Hz for formant estimation; 0 detects it. */
  formantBaseHz?: number;
  /** Loop region in source seconds; `loopStart` 0 with `loopEnd` 0 means no loop. */
  /** Loop start in source seconds. */
  loopStart?: number;
  /** Loop end in source seconds. */
  loopEnd?: number;
}

/** Options for `StretchNode.configure`: the engine's own block sizes (milliseconds), or a preset. */
export interface StretchConfigureOptions {
  /** STFT block length in milliseconds; `null` or omitted uses the preset. */
  blockMs?: number | null;
  /** Hop between blocks in milliseconds; default a quarter of the block. */
  intervalMs?: number;
  /** Spread the per-block work over several render quanta. */
  splitComputation?: boolean;
  /** `"cheaper"` uses less CPU at lower quality. */
  preset?: "default" | "cheaper";
}

/** The input span in seconds that a stretch node still holds. */
export interface StretchSpan {
  /** First held second. */
  start: number;
  /** End of the held audio in seconds. */
  end: number;
}

/**
 * The `signalsmith-stretch` AudioWorkletNode. Every method is a message round-trip to the worklet; await it before relying on its effect.
 * The node holds its own copy of every buffer given to `addBuffers`.
 */
export interface StretchNode extends AudioNode {
  /** Applies `change` to the time map from `change.output`. A later call drops any change still pending in the future. */
  schedule(change: StretchSchedule): Promise<void>;
  /** Starts playing at `when` (default now). */
  start(when?: number): Promise<void>;
  /** Stops at `when` (default now). */
  stop(when?: number): Promise<void>;
  /** Input plus output latency in seconds. */
  latency(): Promise<number>;
  /** Reconfigures the stretcher; block and interval lengths are the engine's own milliseconds. */
  configure(opts: StretchConfigureOptions): Promise<void>;
  /** Appends channel data (one `Float32Array` per channel, copied by the node); resolves with the end time in seconds. */
  addBuffers(buffers: Float32Array[]): Promise<number>;
  /** Drops buffers ending before `toSeconds`, or all of them; resolves with the span still held. */
  dropBuffers(toSeconds?: number): Promise<StretchSpan | void>;
}

/** The default export of `signalsmith-stretch`: creates a node on a context. The offline render engine creates it with `numberOfInputs: 0`, which is silent in a live `AudioContext` with no error. Create it as `{ numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }`, as `LivePlayer` does. */
export type StretchFactory = (ctx: BaseAudioContext, options?: AudioWorkletNodeOptions) => Promise<StretchNode>;
