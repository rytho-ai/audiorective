import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { engine } from "../../src/demos/fx-chain/audio/engine";
import { FxChain } from "../../src/demos/fx-chain/audio/FxChain";

describe("fx-chain engine.setEngine", () => {
  // Nothing here listens: playing the whole chain would only take the audio thread's time from building its worklets.
  beforeAll(() => engine.core.context.suspend());
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("serializes overlapping calls instead of racing to dispose the same chain", async () => {
    const disposeSpy = vi.spyOn(FxChain.prototype, "dispose");
    const before = engine.chain.value;

    const first = engine.setEngine("stretch");
    const second = engine.setEngine("granular");
    await Promise.all([first, second]);

    expect(engine.chain.value.inserts.pitchShift.engine).toBe("granular");
    expect(disposeSpy.mock.instances.filter((i) => i === before)).toHaveLength(1);
  });

  it("carries the loaded drum loop onto the replacement chain", async () => {
    await engine.loopLoaded;
    const loop = engine.chain.value.deck.buffer;
    expect(loop).toBeInstanceOf(AudioBuffer);

    const target = engine.chain.value.inserts.pitchShift.engine === "granular" ? "stretch" : "granular";
    await engine.setEngine(target);

    expect(engine.chain.value.deck.buffer).toBe(loop);
  });

  it("setOrder rebuilds the chain in the new order with settings and the loop kept", async () => {
    await engine.loopLoaded;
    const before = engine.chain.value;
    before.inserts.filter.params.frequency.value = 777;
    before.inserts.filter.params.wet.value = 1;
    const order = [...before.order].reverse();
    await engine.setOrder(order);
    const after = engine.chain.value;
    expect(after).not.toBe(before);
    expect(after.order).toEqual(order);
    expect(after.inserts.filter.params.frequency.value).toBe(777);
    expect(after.inserts.filter.params.wet.value).toBe(1);
    expect(after.deck.buffer).toBe(before.deck.buffer);
  });
});
