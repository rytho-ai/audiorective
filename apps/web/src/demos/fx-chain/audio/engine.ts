import { cell, createEngine, loadAudioBuffer } from "@audiorective/core";
import type { PitchShiftEngine } from "@audiorective/effects";
import { createEngineContext } from "@audiorective/react";
import { createDrumKit } from "../../sequencer/audio/drumKit";
import { FxChain } from "./FxChain";
import { applySettings, readSettings } from "./exportBars";

export const engine = createEngine((ctx) => {
  const kit = createDrumKit(ctx);
  const build = (pitchEngine: PitchShiftEngine, loop: AudioBuffer | null) => {
    const r = new FxChain(ctx, { kit, loop, pitchEngine });
    r.output.connect(ctx.destination);
    return r;
  };
  const chain = cell(build("granular", null));
  // Held outside the chain: a swap in flight builds its replacement from this, and a load that
  // lands mid-swap would otherwise be written to the chain about to be disposed.
  let loop: AudioBuffer | null = null;
  const loopLoaded = loadAudioBuffer(ctx, "/stems/drums.mp3")
    .then((buf) => {
      loop = buf;
      chain.value.deck.buffer = buf;
    })
    .catch((err: unknown) => {
      console.warn("fx-chain: drum loop failed to load", err);
    });

  /** Rebuilds the chain on the other pitch engine, carrying every setting across. */
  const switchTo = async (pitchEngine: PitchShiftEngine): Promise<void> => {
    const old = chain.value;
    if (old.inserts.pitchShift.engine === pitchEngine) return;
    const settings = readSettings(old);
    const wasPlaying = old.deck.cells.isPlaying.value;
    old.stop();
    let next: FxChain | undefined;
    try {
      next = build(pitchEngine, loop);
      await next.ready;
    } catch (err) {
      next?.dispose();
      if (wasPlaying) old.play();
      throw err;
    }
    if (loop && !next.deck.buffer) next.deck.buffer = loop;
    applySettings(next, { ...settings, engine: pitchEngine });
    old.dispose();
    chain.value = next;
    if (wasPlaying) next.play();
  };

  // Queued so two calls in flight don't both read the same `chain.value` and
  // race to dispose it; each waits for the previous switch to finish first.
  // The chain itself never rejects — a failed switch would otherwise wedge
  // every later call — but the promise returned to the caller still does.
  let pending: Promise<void> = Promise.resolve();
  const setEngine = (pitchEngine: PitchShiftEngine): Promise<void> => {
    const result = pending.then(() => switchTo(pitchEngine));
    pending = result.catch(() => {});
    return result;
  };

  return { chain, loopLoaded, setEngine };
});
export const { EngineProvider, useEngine } = createEngineContext(engine);
