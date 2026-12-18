import { cell, createEngine, loadAudioBuffer } from "@audiorective/core";
import type { PitchShiftEngine } from "@audiorective/effects";
import type { InsertKey } from "./FxChain";
import { createEngineContext } from "@audiorective/react";
import { createDrumKit } from "../../sequencer/audio/drumKit";
import { FxChain } from "./FxChain";
import { FX, type FxKey } from "./fxParams";
import { applySettings, readSettings } from "./exportBars";

/** The pedals that start on the board, and on. */
export const INITIAL_BOARD: readonly FxKey[] = ["filter", "delay", "reverb"];

export const engine = createEngine((ctx) => {
  const kit = createDrumKit(ctx);
  const build = (pitchEngine: PitchShiftEngine, loop: AudioBuffer | null, order?: readonly InsertKey[]) => {
    const r = new FxChain(ctx, { kit, loop, pitchEngine, order });
    r.output.connect(ctx.destination);
    return r;
  };
  const first = build("granular", null);
  for (const k of INITIAL_BOARD) FX[k].wet(first).value = FX[k].on;
  const chain = cell(first);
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

  /** Rebuilds the chain on another pitch engine and/or insert order, carrying every setting across. */
  const rebuild = async (pitchEngine: PitchShiftEngine, order?: readonly InsertKey[]): Promise<void> => {
    const old = chain.value;
    const nextOrder = order ?? old.order;
    if (old.inserts.pitchShift.engine === pitchEngine && nextOrder.every((k, i) => k === old.order[i])) return;
    const settings = readSettings(old);
    const wasPlaying = old.deck.cells.isPlaying.value;
    old.stop();
    let next: FxChain | undefined;
    try {
      next = build(pitchEngine, loop, nextOrder);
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
  // race to dispose it; each waits for the previous rebuild to finish first.
  // The chain itself never rejects — a failed switch would otherwise wedge
  // every later call — but the promise returned to the caller still does.
  let pending: Promise<void> = Promise.resolve();
  const queue = (job: () => Promise<void>): Promise<void> => {
    const result = pending.then(job);
    pending = result.catch(() => {});
    return result;
  };
  const setEngine = (pitchEngine: PitchShiftEngine): Promise<void> => queue(() => rebuild(pitchEngine));
  /** Reorders the inserts; the chain is rebuilt in that order with every setting kept. */
  const setOrder = (order: readonly InsertKey[]): Promise<void> => queue(() => rebuild(chain.value.inserts.pitchShift.engine, order));

  return { chain, loopLoaded, setEngine, setOrder };
});
export const { EngineProvider, useEngine } = createEngineContext(engine);
