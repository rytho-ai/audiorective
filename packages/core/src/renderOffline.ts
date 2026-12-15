import { settleContext } from "./AudioProcessor";

export interface RenderOfflineOptions {
  /** Requested render duration in seconds, converted to whole sample frames. */
  seconds: number;
  /** Default 2. */
  channels?: number;
  /** Default 44100. */
  sampleRate?: number;
}

/**
 * Builds an OfflineAudioContext, runs `setup` against it (awaiting it, so
 * worklet-backed processors can finish loading), waits until every processor's
 * settling worklet (`{ settles: true }`, see `AudioProcessor.settled`) has taken the
 * messages posted during `setup`, and returns the render.
 * `setup` may be async: await any processor's `ready` inside it before returning. The result is an `AudioBuffer` (decoded PCM), not file bytes.
 */
export async function renderOffline(options: RenderOfflineOptions, setup: (ctx: OfflineAudioContext) => void | Promise<void>): Promise<AudioBuffer> {
  const sampleRate = options.sampleRate ?? 44100;
  const ctx = new OfflineAudioContext(options.channels ?? 2, Math.ceil(options.seconds * sampleRate - 1e-6), sampleRate);
  await setup(ctx);
  await settleContext(ctx);
  return ctx.startRendering();
}
