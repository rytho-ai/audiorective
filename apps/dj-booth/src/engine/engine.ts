// engine/engine.ts: everything that makes sound, in one `createEngine` call: two decks, two strips, the crossfader, master, the beat FX
// unit and the headphone cue. No DOM, no app state: the App (core/app.ts) wraps it and views read it through the App.
import { createEngine } from "@audiorective/core";
import { LivePlayer } from "@audiorective/player";
import { Channel, Limiter } from "@audiorective/effects";
import { crossfadeGains, type XfAssign, type XfCurve } from "./crossfader";
import { createFx } from "./fx";
import { Hand } from "./hand";
import { createPhones } from "./phones";
import { Strip } from "./strip";

export function createDjEngine() {
  return createEngine((ctx, { defineGraph }) => {
    const deckA = new LivePlayer(ctx);
    const deckB = new LivePlayer(ctx);
    const stripA = new Strip(ctx);
    const stripB = new Strip(ctx);
    // shut while a hand is on the record (hand.ts): the deck runs on behind it
    const gateA = new GainNode(ctx);
    const gateB = new GainNode(ctx);
    const handA = new Hand(ctx, deckA, gateA, stripA.input);
    const handB = new Hand(ctx, deckB, gateB, stripB.input);
    const xfA = new GainNode(ctx);
    const xfB = new GainNode(ctx);
    const mixBus = new GainNode(ctx);
    const master = new Channel(ctx, { gain: 0.8 });
    const limiter = new Limiter(ctx, { threshold: -1 });
    const mainOut = new GainNode(ctx);
    const fx = createFx(ctx, stripA, stripB, master);
    const phones = createPhones(ctx, [stripA, stripB], master, limiter.output, mainOut);

    defineGraph(() => [
      [deckA, gateA],
      [deckB, gateB],
      [gateA, stripA],
      [gateB, stripB],
      [stripA, xfA],
      [stripB, xfB],
      [xfA, mixBus],
      [xfB, mixBus],
      [mixBus, master],
      [master, limiter],
      [limiter, mainOut],
      [mainOut, ctx.destination],
      ...fx.graph,
      [fx.unit.out, limiter],
    ]);

    /** crossfader state: position 0..1 (0 = A), curve, and what each channel is assigned to */
    const xf = { pos: 0.5, curve: "power" as XfCurve, assign: { A: "A", B: "B" } as { A: XfAssign; B: XfAssign } };
    const applyCrossfade = () => {
      const g = crossfadeGains(xf.pos, xf.curve);
      const gain = (as: XfAssign) => (as === "thru" ? 1 : as === "A" ? g.a : g.b);
      xfA.gain.setTargetAtTime(gain(xf.assign.A), ctx.currentTime, 0.004);
      xfB.gain.setTargetAtTime(gain(xf.assign.B), ctx.currentTime, 0.004);
    };

    return {
      deckA,
      deckB,
      handA,
      handB,
      stripA,
      stripB,
      master,
      limiter,
      fx: fx.unit,
      xf,
      applyCrossfade,
      phones,
      nodes: { xfA, xfB, mixBus, mainOut },
    };
  });
}

export type DjEngine = ReturnType<typeof createDjEngine>;
