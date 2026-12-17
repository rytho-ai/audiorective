import { addPiano } from "./piano";
import { loopSeconds } from "../remix";
import { loadAudioBuffer } from "@audiorective/core";
import bass from "../../../web/public/stems/bass.mp3?url";
import drums from "../../../web/public/stems/drums.mp3?url";
import synth1 from "../../../web/public/stems/synth1.mp3?url";
import synth2 from "../../../web/public/stems/synth2.mp3?url";
import vox from "../../../web/public/stems/vox.mp3?url";

/** Downmix a common window with the same edge fades on every channel. */
function loop(ctx: AudioContext, from: number, sources: [AudioBuffer, number][], length: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const start = Math.floor(from * sr);
  const len = length;
  const out = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
  const o = out.getChannelData(0);
  for (const [s, gain] of sources) {
    const chans = Array.from({ length: s.numberOfChannels }, (_, c) => s.getChannelData(c));
    const g = gain / chans.length;
    for (let i = 0; i < len; i++) for (const ch of chans) o[i]! += ch[start + i]! * g;
  }
  const fade = Math.floor((from === 24 ? 0.03 : 0.006) * sr);
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    o[i]! *= w;
    o[len - 1 - i]! *= w;
  }
  return out;
}

export async function loadLoops(ctx: AudioContext) {
  const [beat, low, lead, chords, voice] = await Promise.all([drums, bass, synth1, synth2, vox].map((url) => loadAudioBuffer(ctx, url)));
  // The vocal section starts at bar 25. Use two four-bar phrases, exactly
  // twice the key loop in samples. The stems have a short pickup before the kick.
  const phrase = (source: AudioBuffer, gain: number) =>
    loop(ctx, 6 * loopSeconds + 0.05, [[source, gain]], 2 * Math.round(loopSeconds * ctx.sampleRate));
  const keys = phrase(chords, 0.44);
  addPiano(keys);
  return {
    radio: loop(
      ctx,
      24,
      [
        [beat, 0.5],
        [low, 0.45],
        [lead, 0.35],
        [voice, 0.3],
      ],
      8 * ctx.sampleRate,
    ),
    drums: phrase(beat, 0.225),
    bass: phrase(low, 0.46),
    keys,
    voice: phrase(voice, 0.4),
  };
}
