import { describe, expect, it } from "vitest";
import { buildSlab } from "../src/engine/engine";

const SR = 44100;
const FROM = 0.3; // seconds the start-up settles for before the largest jump is read

/**
 * Renders a steady 220 Hz tone through one strip of the buses, runs `act` at 0.6 s and 1.2 s (the context suspended, as a key press would
 * land between two render quanta), and returns the largest sample-to-sample jump of the left channel after the start-up.
 */
async function largestJump(strip: "dry" | "feed" | "key", act: (g: ReturnType<typeof buildSlab>, step: number) => void) {
  const ctx = new OfflineAudioContext(2, 2 * SR, SR);
  const g = buildSlab(ctx);
  await Promise.all([g.limiter.ready, g.buses.ducker.ready, g.buses.glue.ready]);
  const tone = new OscillatorNode(ctx, { frequency: 220 });
  const level = new GainNode(ctx, { gain: 0.5 });
  tone.connect(level);
  const b = g.buses;
  level.connect(strip === "dry" ? b.dry.input : strip === "feed" ? b.feed[0].input : b["keyCh"].input);
  tone.start();
  for (const [i, t] of [0.6, 1.2].entries()) {
    void ctx.suspend(t).then(() => {
      act(g, i);
      void ctx.resume();
    });
  }
  const left = (await ctx.startRendering()).getChannelData(0);
  let worst = 0;
  for (let i = Math.ceil(FROM * SR) + 1; i < left.length; i++) worst = Math.max(worst, Math.abs(left[i]! - left[i - 1]!));
  return worst;
}

describe("a routing switch while a tone plays", () => {
  // a 220 Hz tone at 0.5 moves at most 2*pi*220/44100*0.5 = 0.0157 per sample; a hard gate on a send would jump by up to 0.5
  const STEADY = 0.03;

  it("serial and parallel routing do not click", async () => {
    expect(await largestJump("feed", (g) => g.buses.toggleRouting())).toBeLessThan(STEADY);
  });

  it("the DRY join moving before or after BUS 4 does not click", async () => {
    expect(await largestJump("dry", (g) => g.buses.toggleDryJoin())).toBeLessThan(STEADY);
  });

  it("moving the sidechain key pad to another destination does not click", async () => {
    const jump = await largestJump("key", (g, step) => {
      if (step === 0) g.buses.setKeyPad("A-1");
      g.buses.setWhere("A-1", step === 0 ? 1 : 2);
    });
    expect(jump).toBeLessThan(STEADY);
  });
});
