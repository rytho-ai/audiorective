// Player hit sounds: two short one-shots, played the moment a key goes down.
// centre = a low drum-head thump, rim = a high dry tick. Both go to the master next to the music.
import { Sampler, type SoundFactory } from "@audiorective/core";

function env(ctx: BaseAudioContext, when: number, len: number, peak: number) {
  const g = new GainNode(ctx, { gain: peak });
  g.gain.setValueAtTime(peak, when);
  g.gain.exponentialRampToValueAtTime(0.0005, when + len);
  return g;
}

/** drum head: sine falling 230 -> 95 Hz in 45 ms, about 110 ms long */
export const hitCentre: SoundFactory = (ctx, hit) => {
  const osc = new OscillatorNode(ctx, { type: "sine", frequency: 230 });
  osc.frequency.setValueAtTime(230, hit.when);
  osc.frequency.exponentialRampToValueAtTime(95, hit.when + 0.045);
  const g = env(ctx, hit.when, 0.11, 0.8 * hit.velocity);
  osc.connect(g);
  return { output: g, sources: [osc], duration: 0.12 };
};

/** rim: two high partials with a very short decay, about 45 ms long */
export const hitRim: SoundFactory = (ctx, hit) => {
  const a = new OscillatorNode(ctx, { type: "triangle", frequency: 1750 });
  const b = new OscillatorNode(ctx, { type: "square", frequency: 2620 });
  const bg = new GainNode(ctx, { gain: 0.25 });
  const g = env(ctx, hit.when, 0.045, 0.55 * hit.velocity);
  a.connect(g);
  b.connect(bg).connect(g);
  return { output: g, sources: [a, b], duration: 0.05 };
};

export type HitSamplers = { hitCentre: Sampler; hitRim: Sampler };
export function createHitSamplers(ctx: AudioContext): HitSamplers {
  return {
    hitCentre: new Sampler(ctx, { sound: hitCentre, release: 0.01, polyphony: 8 }),
    hitRim: new Sampler(ctx, { sound: hitRim, release: 0.005, polyphony: 8 }),
  };
}
