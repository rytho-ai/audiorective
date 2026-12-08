import { pcmFromAudioBuffer } from "@audiorective/core";
import { summarizePeaks } from "@audiorective/core/peaks";

/** 128 values 0..1 for the wave screen: the larger magnitude of each bin's extremes, scaled to the loudest bin. */
export function peaks128(buffer: AudioBuffer): number[] {
  const s = summarizePeaks(pcmFromAudioBuffer(buffer), { framesPerPeak: Math.max(1, Math.ceil(buffer.length / 128)) });
  const out = Array.from({ length: 128 }, (_, i) => (i < s.max.length ? Math.max(Math.abs(s.min[i]!), Math.abs(s.max[i]!)) : 0));
  const m = Math.max(1e-9, ...out);
  return out.map((v) => v / m);
}
