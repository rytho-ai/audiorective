import type { StretchNode } from "signalsmith-stretch";

/** Loads the optional `signalsmith-stretch` peer lazily; a failed import becomes `Error(missingMessage)` with the cause attached. */
export async function loadSignalsmith(missingMessage: string) {
  try {
    return (await import("signalsmith-stretch")).default;
  } catch (cause) {
    throw new Error(missingMessage, { cause });
  }
}

export type SignalsmithFactory = Awaited<ReturnType<typeof loadSignalsmith>>;

/** One correspondence between a source frame and an output frame. */
export interface WarpPoint {
  sourceFrame: number;
  outputFrame: number;
}

/** Output quantum of an `OfflineAudioContext`: suspend times are multiples of it, and two cannot share one. */
const QUANTUM = 128;
/** Seconds ahead of a segment start at which the next segment is scheduled, when the previous segment is long enough. */
const LOOKAHEAD = 0.25;
/** Output frames rendered past the end so the context outlives the last segment. */
const TAIL = 8192;

/**
 * Renders `channels` into `outputFrames` frames, piecewise-linear through the interior `anchors`.
 *
 * `schedule()` prunes its time map against the context's current time, which is 0 before an offline render, so
 * several future segments cannot be queued up front (later calls wipe earlier ones and the render is silent).
 * Segment 0 is scheduled before rendering; every later segment is scheduled from an `OfflineAudioContext.suspend()`
 * callback, once the previous one is current. `signal` is checked between segments: an abort rejects with its
 * reason at once and the remaining segments are skipped, though a started render itself cannot be cancelled.
 * The output is not limited: Signalsmith overshoots a full-scale input by up to about 2.5 dB.
 */
export async function renderPiecewise(options: {
  SignalsmithStretch: SignalsmithFactory;
  channels: Float32Array[];
  sampleRate: number;
  outputFrames: number;
  anchors: readonly WarpPoint[];
  signal: AbortSignal;
}): Promise<Float32Array<ArrayBuffer>[]> {
  const { SignalsmithStretch, channels, sampleRate, outputFrames, anchors, signal } = options;
  const frames = channels[0]!.length;
  const count = channels.length;
  const points = [{ sourceFrame: 0, outputFrame: 0 }, ...anchors, { sourceFrame: frames, outputFrame: outputFrames }];
  const segments = points.slice(0, -1).map((point, i) => ({
    start: point.outputFrame,
    input: point.sourceFrame / sampleRate,
    rate: (points[i + 1]!.sourceFrame - point.sourceFrame) / (points[i + 1]!.outputFrame - point.outputFrame),
  }));
  const schedule = (node: StretchNode, segment: (typeof segments)[number], first: boolean) =>
    node.schedule({ output: segment.start / sampleRate, input: segment.input, rate: segment.rate, ...(first && { active: true }) });

  signal.throwIfAborted();
  const ctx = new OfflineAudioContext(count, outputFrames + TAIL, sampleRate);
  const node = await SignalsmithStretch(ctx, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [count] });
  let failure: unknown;
  try {
    node.connect(ctx.destination);
    await node.addBuffers(channels);
    await schedule(node, segments[0]!, true);
    const latency = Math.ceil((await node.latency()) * sampleRate);
    let lastSuspend = 0;
    for (let i = 1; i < segments.length; i++) {
      const start = segments[i]!.start;
      // As late as the node's output latency allows, but early enough that the previous segment is current.
      const wanted = start - Math.max(Math.round(LOOKAHEAD * sampleRate), 2 * latency);
      const latest = start - latency - 2 * QUANTUM;
      let at = Math.ceil(Math.max(segments[i - 1]!.start + 2 * QUANTUM, Math.min(wanted, latest)) / QUANTUM) * QUANTUM;
      if (at >= start - latency) at = Math.floor((start - latency - QUANTUM) / QUANTUM) * QUANTUM; // segment shorter than the latency: best effort
      at = Math.max(at, lastSuspend + QUANTUM, QUANTUM);
      lastSuspend = at;
      const segment = segments[i]!;
      void ctx.suspend(at / sampleRate).then(async () => {
        try {
          if (!signal.aborted && failure === undefined) await schedule(node, segment, false);
        } catch (error) {
          failure = error;
        } finally {
          await ctx.resume();
        }
      });
    }
    const aborted = new Promise<never>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const rendering = ctx.startRendering();
    // An abort rejects now; the render finishes in the background (it is fast) and is discarded.
    rendering.catch(() => {});
    const rendered = await Promise.race([rendering, aborted]);
    signal.throwIfAborted();
    if (failure !== undefined) throw failure;
    return Array.from({ length: count }, (_, c) => rendered.getChannelData(c).slice(0, outputFrames));
  } finally {
    void node.stop().catch(() => {});
  }
}
