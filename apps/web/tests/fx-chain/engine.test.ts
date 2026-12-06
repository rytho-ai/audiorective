import { afterEach, describe, expect, it, vi } from "vitest";
import { engine } from "../../src/demos/fx-chain/audio/engine";
import { FxChain } from "../../src/demos/fx-chain/audio/FxChain";

describe("fx-chain engine.setEngine", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("serializes overlapping calls instead of racing to dispose the same chain", async () => {
    await engine.core.resume();
    const disposeSpy = vi.spyOn(FxChain.prototype, "dispose");
    const before = engine.chain.value;

    const first = engine.setEngine("stretch");
    const second = engine.setEngine("granular");
    await Promise.all([first, second]);

    expect(engine.chain.value.inserts.pitchShift.engine).toBe("granular");
    expect(disposeSpy.mock.instances.filter((i) => i === before)).toHaveLength(1);
  });

  it("carries the loaded drum loop onto the replacement chain", async () => {
    await engine.core.resume();
    await engine.loopLoaded;
    const loop = engine.chain.value.deck.buffer;
    expect(loop).toBeInstanceOf(AudioBuffer);

    const target = engine.chain.value.inserts.pitchShift.engine === "granular" ? "stretch" : "granular";
    await engine.setEngine(target);

    expect(engine.chain.value.deck.buffer).toBe(loop);
  });
});
