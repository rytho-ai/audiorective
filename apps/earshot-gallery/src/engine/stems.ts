import { loadAudioBuffer } from "@audiorective/core";
import bass from "../../../web/public/stems/bass.mp3?url";
import drums from "../../../web/public/stems/drums.mp3?url";
import synth1 from "../../../web/public/stems/synth1.mp3?url";
import synth2 from "../../../web/public/stems/synth2.mp3?url";
import vox from "../../../web/public/stems/vox.mp3?url";

/** Downmix a common eight-second window with the same edge fades on every channel. */
function loop(ctx: AudioContext, from: number, sources: [AudioBuffer, number][]): AudioBuffer {
  const sr = ctx.sampleRate;
  const start = Math.floor(from * sr);
  const len = 8 * sr;
  const out = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  const o = out.getChannelData(0);
  for (const [s, gain] of sources) {
    const chans = Array.from({ length: s.numberOfChannels }, (_, c) => s.getChannelData(c));
    const g = gain / chans.length;
    for (let i = 0; i < len; i++) for (const ch of chans) o[i]! += ch[start + i]! * g;
  }
  const fade = Math.floor(0.03 * sr);
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    o[i]! *= w;
    o[len - 1 - i]! *= w;
  }
  return out;
}

export async function loadLoops(ctx: AudioContext) {
  const [beat, low, lead, chords, voice] = await Promise.all([drums, bass, synth1, synth2, vox].map((url) => loadAudioBuffer(ctx, url)));
  // The original radio passage has no lead vocal. The later vocal phrase uses synth2.
  return {
    radio: loop(ctx, 24, [
      [beat, 0.5],
      [low, 0.45],
      [lead, 0.35],
      [voice, 0.3],
    ]),
    drums: loop(ctx, 72, [[beat, 0.36]]),
    bass: loop(ctx, 72, [[low, 0.48]]),
    keys: loop(ctx, 72, [[chords, 0.64]]),
    voice: loop(ctx, 72, [[voice, 0.52]]),
  };
}
