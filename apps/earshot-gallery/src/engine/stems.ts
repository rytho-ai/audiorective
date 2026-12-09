import { loadAudioBuffer } from "@audiorective/core";
import bass from "../../../web/public/stems/bass.mp3?url";
import drums from "../../../web/public/stems/drums.mp3?url";
import synth1 from "../../../web/public/stems/synth1.mp3?url";
import vox from "../../../web/public/stems/vox.mp3?url";

const MIX: { url: string; gain: number }[] = [
  { url: drums, gain: 0.5 },
  { url: bass, gain: 0.45 },
  { url: synth1, gain: 0.35 },
  { url: vox, gain: 0.3 },
];

/** A mono loop from the repo stems: `seconds` long from `from`, summed, with short edge fades so the loop point does not click. */
export async function loadRadioLoop(ctx: AudioContext, from = 24, seconds = 8): Promise<AudioBuffer> {
  const stems = await Promise.all(MIX.map((m) => loadAudioBuffer(ctx, m.url)));
  const sr = ctx.sampleRate;
  const start = Math.floor(from * sr);
  const len = Math.floor(seconds * sr);
  const out = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  const o = out.getChannelData(0);
  stems.forEach((s, k) => {
    const chans = Array.from({ length: s.numberOfChannels }, (_, c) => s.getChannelData(c));
    const g = MIX[k]!.gain / chans.length;
    for (let i = 0; i < len; i++) for (const ch of chans) o[i]! += ch[start + i]! * g;
  });
  const fade = Math.floor(0.03 * sr);
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    o[i]! *= w;
    o[len - 1 - i]! *= w;
  }
  return out;
}
