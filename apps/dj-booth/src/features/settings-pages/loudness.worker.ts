// Loudness measurement off the main thread: `measureLoudness` from @audiorective/analysis is synchronous and linear in the length
// (a few seconds for a long track), so the page hands it the channels and gets the integrated LUFS back.
import { measureLoudness } from "@audiorective/analysis/loudness";

export type LoudnessRequest = { id: number; channels: Float32Array[]; sampleRate: number };
export type LoudnessReply = { id: number; lufs: number | null; truePeakDb: number | null } | { id: number; error: string };

self.onmessage = (event: MessageEvent<LoudnessRequest>) => {
  const { id, channels, sampleRate } = event.data;
  try {
    const r = measureLoudness({ channels, sampleRate });
    (self as unknown as Worker).postMessage({ id, lufs: r.integratedLUFS, truePeakDb: r.truePeakDbTP } satisfies LoudnessReply);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, error: String((e as Error).message ?? e) } satisfies LoudnessReply);
  }
};
