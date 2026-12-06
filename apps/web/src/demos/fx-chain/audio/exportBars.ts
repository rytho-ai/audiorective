import { renderOffline } from "@audiorective/core";
import type { PitchShiftEngine } from "@audiorective/effects";
import { createDrumKit } from "../../sequencer/audio/drumKit";
import { FxChain, type InsertKey, type SendKey } from "./FxChain";
import { encodeWav } from "./wavEncode";

export interface ChainSettings {
  engine: PitchShiftEngine;
  pitch: number;
  inserts: Record<InsertKey, { wet: number; value: number }>;
  sends: Record<SendKey, number>;
  compressor: { threshold: number; ratio: number };
  limiter: { threshold: number };
}

const insertValue = {
  pitchShift: (r: FxChain) => r.inserts.pitchShift.params.pitch,
  filter: (r: FxChain) => r.inserts.filter.params.frequency,
  frequencyShifter: (r: FxChain) => r.inserts.frequencyShifter.params.frequency,
  distortion: (r: FxChain) => r.inserts.distortion.params.distortion,
  phaser: (r: FxChain) => r.inserts.phaser.params.octaves,
} as const;

export function readSettings(chain: FxChain): ChainSettings {
  const inserts = Object.fromEntries(
    (Object.keys(insertValue) as InsertKey[]).map((k) => [k, { wet: chain.inserts[k].params.wet.value, value: insertValue[k](chain).value }]),
  ) as ChainSettings["inserts"];
  return {
    engine: chain.inserts.pitchShift.engine,
    pitch: chain.inserts.pitchShift.params.pitch.value,
    inserts,
    sends: { delay: chain.sends.delay.send.params.gain.value, reverb: chain.sends.reverb.send.params.gain.value },
    compressor: { threshold: chain.compressor.params.threshold.value, ratio: chain.compressor.params.ratio.value },
    limiter: { threshold: chain.limiter.params.threshold.value },
  };
}

export function applySettings(chain: FxChain, s: ChainSettings): void {
  for (const k of Object.keys(insertValue) as InsertKey[]) {
    chain.inserts[k].params.wet.value = s.inserts[k].wet;
    insertValue[k](chain).value = s.inserts[k].value;
  }
  chain.sends.delay.send.params.gain.value = s.sends.delay;
  chain.sends.reverb.send.params.gain.value = s.sends.reverb;
  chain.compressor.params.threshold.value = s.compressor.threshold;
  chain.compressor.params.ratio.value = s.compressor.ratio;
  chain.limiter.params.threshold.value = s.limiter.threshold;
}

/** Renders `bars` of the pad pattern through a fresh FxChain with the live chain's settings. */
export async function exportBars(bars: number, bpm: number, settings: ChainSettings, loop: AudioBuffer | null): Promise<Blob> {
  const seconds = (bars * 4 * 60) / bpm + 1;
  const buffer = await renderOffline({ seconds }, async (ctx) => {
    const chain = new FxChain(ctx, { kit: createDrumKit(ctx), loop, pitchEngine: settings.engine });
    chain.output.connect(ctx.destination);
    await chain.ready;
    applySettings(chain, settings);
    if (loop) chain.play(0);
    chain.scheduleBars(bars, bpm, 0);
  });
  return encodeWav(buffer);
}
