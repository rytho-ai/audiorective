import { encodeWav, renderOffline } from "@audiorective/core";
import type { PitchShiftEngine } from "@audiorective/effects";
import { createDrumKit } from "../../sequencer/audio/drumKit";
import { FxChain, type InsertKey } from "./FxChain";
import { FX, FX_KEYS, type FxKey } from "./fxParams";

export interface ChainSettings {
  engine: PitchShiftEngine;
  /** Insert order, first to last. Applied when a chain is built, so it travels in `FxChainOptions`, not `applySettings`. */
  order: InsertKey[];
  /** Per effect: its wet (or send level) and the two main params the pedal's knobs drive. */
  fx: Record<FxKey, { wet: number; a: number; b: number }>;
  limiter: { threshold: number };
}

export function readSettings(chain: FxChain): ChainSettings {
  const fx = Object.fromEntries(
    FX_KEYS.map((k) => [k, { wet: FX[k].wet(chain).value, a: FX[k].a(chain).value, b: FX[k].b(chain).value }]),
  ) as ChainSettings["fx"];
  return { engine: chain.inserts.pitchShift.engine, order: [...chain.order], fx, limiter: { threshold: chain.limiter.params.threshold.value } };
}

export function applySettings(chain: FxChain, s: ChainSettings): void {
  for (const k of FX_KEYS) {
    // a and b first: for pedals whose knob is the wet itself, the stored wet wins last
    FX[k].a(chain).value = s.fx[k].a;
    FX[k].b(chain).value = s.fx[k].b;
    FX[k].wet(chain).value = s.fx[k].wet;
  }
  chain.limiter.params.threshold.value = s.limiter.threshold;
}

/** Renders `bars` of the pad pattern through a fresh FxChain with the live chain's settings. */
export async function exportBars(bars: number, bpm: number, settings: ChainSettings, loop: AudioBuffer | null): Promise<Blob> {
  const seconds = (bars * 4 * 60) / bpm + 1;
  const buffer = await renderOffline({ seconds }, async (ctx) => {
    const chain = new FxChain(ctx, { kit: createDrumKit(ctx), loop, pitchEngine: settings.engine, order: settings.order });
    chain.output.connect(ctx.destination);
    await chain.ready;
    applySettings(chain, settings);
    if (loop) chain.play(0);
    chain.scheduleBars(bars, bpm, 0);
  });
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  return encodeWav({ sampleRate: buffer.sampleRate, channels }, { bitDepth: 16 });
}
