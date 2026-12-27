import { Clock } from "@audiorective/clock";
import { PadBank } from "@audiorective/pads";
import { StepSequencer } from "@audiorective/sequencer";
import { createDrumKit } from "../sequencer/audio/drumKit";

export const voices = ["kick", "snare", "hat", "clap"] as const;
export const colors = ["#ffac29", "#ff6720", "#ffe2a0", "#cc8639"];
export const preset = { kick: "X..x..X...X...x.", snare: "....X.......X...", hat: "x.x.x.xx..x.x.xx", clap: "....x....x..x..." };

export function createBeat() {
  const ctx = new AudioContext();
  const kit = createDrumKit(ctx);
  const bank = new PadBank(
    ctx,
    voices.map((id) => ({ id, sound: kit[id] })),
  );
  const gain = ctx.createGain();
  gain.gain.value = 0.44;
  bank.connect(gain);
  gain.connect(ctx.destination);
  const seq = new StepSequencer(
    { ...preset },
    {
      onHit(hit) {
        const voice = bank.trigger(hit.lane, { velocity: hit.velocity, when: hit.when });
        return () => voice?.stop();
      },
    },
  );
  const clock = new Clock({ context: ctx, bpm: 120, lookAhead: 1.5 });
  clock.attach(seq);
  function cell(index: number) {
    return seq.lanes[voices[Math.floor(index / 16)]].steps[index % 16];
  }
  return {
    clock,
    get phase() {
      return Math.max(0, clock.beat * 4) % 16;
    },
    active: (i: number) => cell(i).velocity > 0,
    toggle(i: number) {
      const step = cell(i);
      step.velocity = step.velocity ? 0 : 0.9;
    },
    reset() {
      for (const id of voices) seq.lanes[id].pattern = preset[id];
    },
    async start() {
      await ctx.resume();
      clock.start(ctx.currentTime + 0.05);
    },
    dispose() {
      clock.stop();
      seq.dispose();
      clock.dispose();
      bank.dispose();
      gain.disconnect();
      void ctx.close();
    },
  };
}
export type Beat = ReturnType<typeof createBeat>;
