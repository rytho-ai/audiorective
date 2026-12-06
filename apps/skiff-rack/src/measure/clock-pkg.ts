import { Clock, Timeline, LinearBarRuler, renderTimeline } from "@audiorective/clock";
import { gateOnsets } from "./dsp";

/**
 * Does `@audiorective/clock` fit the rack's global clock? The package schedules events at absolute audio times from a main-thread
 * look-ahead; the rack needs a pulse on a cable. Here the Clock writes pulses into a ConstantSourceNode's offset with
 * setValueAtTime and the render is measured: onset accuracy over 60 s at 120 BPM, and what a tempo change at t = 10 s does.
 */
export async function clockPackage(seconds = 60) {
  const sampleRate = 48000;
  let changeAt = -1;
  const buf = await renderTimeline(
    {
      seconds,
      channels: 1,
      sampleRate,
      actions: [
        {
          at: 10,
          run: () => {
            changeAt = state.ctx!.currentTime;
            state.clock!.bpm.value = 150;
          },
        },
      ],
    },
    (ctx, tickSource) => {
      const cs = new ConstantSourceNode(ctx, { offset: 0 });
      cs.connect(ctx.destination);
      cs.start();
      const timeline = new Timeline({ audioContext: ctx, bpm: 120 }).addRuler("bar", new LinearBarRuler({ numerator: 4, denominator: 4 }));
      const clock = new Clock({
        timeline,
        tickSource,
        onTick(window) {
          for (const { when } of window.rulers.bar.grid(8)) {
            cs.offset.setValueAtTime(2, when);
            cs.offset.setValueAtTime(0, when + 0.1);
          }
        },
      });
      state.ctx = ctx;
      state.clock = clock;
      clock.start();
    },
  );
  const x = buf.getChannelData(0);
  const ons = gateOnsets(x, 1);
  // before the tempo change the grid is 0.25 s; after it, 0.2 s steps from some beat
  let worstBefore = 0;
  ons.forEach((s, n) => {
    const t = s / sampleRate;
    if (t < 9.9) worstBefore = Math.max(worstBefore, Math.abs(t - n * 0.25));
  });
  const after = ons.map((s) => s / sampleRate).filter((t) => t > changeAt);
  const gaps = after.slice(1, 8).map((t, i) => +(t - after[i]!).toFixed(4));
  return {
    onsets: ons.length,
    worstErrMsBeforeChange: +(worstBefore * 1000).toFixed(4),
    changeAtS: +changeAt.toFixed(4),
    firstPulsesAfterChangeS: after.slice(0, 8).map((t) => +t.toFixed(4)),
    gapsAfterChangeS: gaps,
  };
}
const state: { ctx?: BaseAudioContext; clock?: Clock } = {};
(window as unknown as { p3clock: unknown }).p3clock = { clockPackage };
