// The sound: a clock plays a MidiClip into MidiToCv, one kit model in a dsp() kernel, then library effects.
// Every voice of the module only hands its hit to the one shared kit; the first voice renders it.
import { Clock } from "@audiorective/clock";
import { AudioEngine, defineModule, dsp, jack, param } from "@audiorective/core";
import { Channel, Compressor, Limiter, Reverb } from "@audiorective/effects";
import { MidiClip } from "@audiorective/midi";
import { MidiToCv } from "@audiorective/midi/web";
import model from "./kit-model.js?raw";
import { GM, type PieceName } from "./pieces";
import type { Song } from "./songs";

const VOICES = 8;
/** The kernel takes one render block to gather the hits of all its voices. */
const BLOCK = 128;
/** The place of a hit as the note's `timbre`: 0 is the centre of the head, 1 the rim. Without one the drummer chooses, and `timbre` is 0; a hit on the very centre is a hair beside it. */
const place = (spot?: number) => (spot === undefined ? undefined : { timbre: [{ time: 0, value: Math.min(1, Math.max(0.001, spot)) }] });

export const DrumKit = defineModule({
  type: "glass-drum-kit",
  title: "Drum kit",
  params: { pedal: param.number({ default: 0, min: 0, max: 1, label: "Hi-hat pedal" }) },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    velocity: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ kind: "gate", voices: true }),
    spot: jack.controlIn({
      voices: true,
      label: "Spot",
      description: "Where the stick lands, from the centre (0) to the rim (1). At 0 the kit chooses.",
    }),
    out: jack.audioOut(),
  },
  dsp: dsp({
    latency: BLOCK,
    prelude: model.replace(/^export /gm, "") + "\nlet KIT = null;",
    state: () => ({ high: 0, block: -1, i: 0 }),
    sample({ inputs, outputs, params, state, voice, sampleRate }) {
      // the prelude's names exist only inside the worklet
      // @ts-ignore
      const kit = (KIT ??= new Kit(sampleRate));
      // @ts-ignore
      const block: number = currentFrame;
      if (state.block !== block) {
        state.block = block;
        state.i = 0;
      } else state.i++;
      const frame = block + state.i;
      if (inputs.trig! > 0.5 && state.high <= 0.5)
        kit.queue(frame + 128, Math.round(60 + 12 * inputs.pitch!), inputs.velocity, inputs.spot || undefined);
      state.high = inputs.trig!;
      if (voice === 0) outputs.out = kit.tick(frame, params.pedal);
    },
  }),
});

export async function createSound(context?: AudioContext) {
  const engine = new AudioEngine(context);
  const ctx = engine.context;
  await Promise.all([MidiToCv.load(ctx), DrumKit.load(ctx)]);
  const keys = engine.register(new MidiToCv(ctx, { voices: VOICES }));
  const kit = engine.register(new DrumKit(ctx, { voices: VOICES }));
  const channel = engine.register(new Channel(ctx, { gain: 1.25 }));
  const compressor = engine.register(new Compressor(ctx, { threshold: -14, ratio: 3, attack: 0.008, release: 0.14, makeup: 5 }));
  const room = engine.register(new Reverb(ctx, { decay: 1.1, preDelay: 0.012, wet: 0.13 }));
  const limiter = engine.register(new Limiter(ctx, { threshold: -1, release: 0.08 }));
  // these three load worklets or an impulse response, and pass nothing until they are ready
  await Promise.all([compressor.ready, room.ready, limiter.ready]);
  // wired through the engine, so its time map knows how late the graph is
  engine.defineGraph(() => [
    [keys.jacks.pitch, kit.jacks.pitch],
    [keys.jacks.velocity, kit.jacks.velocity],
    [keys.jacks.trig, kit.jacks.trig],
    [keys.jacks.timbre, kit.jacks.spot],
    [kit.jacks.out, channel],
    [channel, compressor],
    [compressor, room],
    [room, limiter],
    [limiter, ctx.destination],
  ]);

  const clock = new Clock({ context: ctx, bpm: 92 });
  const clip = new MidiClip([], { instrument: keys });
  clock.attach(clip);

  return {
    engine,
    context: ctx,
    clock,
    channel,
    load(next: Song) {
      clock.stop();
      clip.setNotes(next.notes.map((n) => ({ pitch: GM[n.piece], velocity: n.velocity, expression: place(n.spot), start: n.beat, duration: 0.05 })));
      clock.bpm.value = next.bpm;
    },
    /** Starts a little ahead, so that the sticks are seen rising before the first stroke. */
    start() {
      clock.stop();
      clock.start(ctx.currentTime + 0.6);
    },
    /** The beat the listener is hearing now. */
    heardBeat(): number {
      return clock.timeline.timeToBeat(engine.time.heard);
    },
    /** A stroke by hand, at once unless `when` says otherwise. */
    play(piece: PieceName, velocity: number, spot?: number, when = ctx.currentTime) {
      keys.noteOn(GM[piece], { velocity, expression: place(spot), when });
      keys.noteOff(GM[piece], when + 0.03);
    },
    pedal(openness: number) {
      kit.params.pedal.value = openness;
    },
    dispose() {
      clock.dispose();
      clip.dispose();
      engine.dispose();
    },
  };
}

/** A whole piece as it leaves the speakers, faster than it plays: for a film or a file. `lead` seconds of silence come first. */
export async function mix(song: Song, seconds: number, sampleRate = 48000, lead = 0): Promise<AudioBuffer> {
  const offline = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const sound = await createSound(offline as unknown as AudioContext);
  for (const n of song.notes) sound.play(n.piece, n.velocity, n.spot, lead + (n.beat * 60) / song.bpm);
  return offline.startRendering();
}
export type Sound = Awaited<ReturnType<typeof createSound>>;
