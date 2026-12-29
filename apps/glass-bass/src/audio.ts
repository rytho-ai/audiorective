/**
 * The sound: a MidiClip per string -> its own one-voice MidiToCv -> one physical model module -> pickup chain and cabinet
 * from the effects library -> Channel -> speakers. The clock plays the clips; nothing here keeps time by hand.
 */
import { createEngine, defineModule, dsp, jack, param } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { Compressor, Channel, Distortion, Equalizer, Filter, Reverb } from "@audiorective/effects";
import { MidiClip, type NoteExpression } from "@audiorective/midi";
import { MidiToCv } from "@audiorective/midi/web";
import model from "./bass-model.js?raw";
import type { BassStrings } from "./bass-model.js";
import { strokes, type Plan } from "./score";

/** The model file as worklet text: the same code Node tests, minus the module keywords. */
export const prelude = model.replace(/^export /gm, "");

export const BassModule = defineModule({
  type: "glass-bass-strings",
  title: "Bass strings",
  description: "Four waveguide bass strings with two pickups. Each string has its own gate, pitch and velocity input.",
  params: {
    tone: param.number({ label: "Tone", default: 0.62, min: 0, max: 1 }),
    blend: param.number({ label: "Pickup blend", default: 0.35, min: 0, max: 1 }),
  },
  jacks: {
    gate0: jack.controlIn({ kind: "gate", label: "E gate", voices: true }),
    pitch0: jack.controlIn({ kind: "pitch", label: "E pitch", voices: true }),
    short0: jack.controlIn({ label: "Short stroke", voices: true }),
    velocity0: jack.controlIn({ label: "E velocity", voices: true }),
    gate1: jack.controlIn({ kind: "gate", label: "A gate", voices: true }),
    pitch1: jack.controlIn({ kind: "pitch", label: "A pitch", voices: true }),
    short1: jack.controlIn({ label: "Short stroke", voices: true }),
    velocity1: jack.controlIn({ label: "A velocity", voices: true }),
    gate2: jack.controlIn({ kind: "gate", label: "D gate", voices: true }),
    pitch2: jack.controlIn({ kind: "pitch", label: "D pitch", voices: true }),
    short2: jack.controlIn({ label: "Short stroke", voices: true }),
    velocity2: jack.controlIn({ label: "D velocity", voices: true }),
    gate3: jack.controlIn({ kind: "gate", label: "G gate", voices: true }),
    pitch3: jack.controlIn({ kind: "pitch", label: "G pitch", voices: true }),
    short3: jack.controlIn({ label: "Short stroke", voices: true }),
    velocity3: jack.controlIn({ label: "G velocity", voices: true }),
    out: jack.audioOut(),
  },
  dsp: dsp({
    prelude,
    state: () => ({ bass: null as unknown as BassStrings }),
    sample({ inputs, outputs, params, state, sampleRate }) {
      // @ts-expect-error BassStrings is a class of the prelude, which the worklet runs first
      const bass: BassStrings = state.bass || (state.bass = new BassStrings(sampleRate));
      bass.setTone(params.tone!);
      bass.setBlend(params.blend!);
      // MidiToCv: pitch is 1 per octave with 0 at middle C (MIDI 60)
      bass.control(0, inputs.gate0!, 60 + 12 * inputs.pitch0!, inputs.velocity0!, inputs.short0! > 0.5);
      bass.control(1, inputs.gate1!, 60 + 12 * inputs.pitch1!, inputs.velocity1!, inputs.short1! > 0.5);
      bass.control(2, inputs.gate2!, 60 + 12 * inputs.pitch2!, inputs.velocity2!, inputs.short2! > 0.5);
      bass.control(3, inputs.gate3!, 60 + 12 * inputs.pitch3!, inputs.velocity3!, inputs.short3! > 0.5);
      outputs.out = bass.sample();
    },
  }),
});

export type Audio = Awaited<ReturnType<typeof createAudio>>;

/** A whole line as it leaves the speakers, faster than it plays: for a film or a file. */
export async function mix(line: Plan, seconds: number, sampleRate = 48000): Promise<AudioBuffer> {
  const context = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const { keys } = await createAudio(context);
  for (const s of strokes(line)) {
    keys[s.string]!.noteOn(s.midi, { velocity: s.velocity, when: s.on, expression: s.expression });
    keys[s.string]!.noteOff(s.midi, s.end);
  }
  return context.startRendering();
}

/** `offline` renders the same graph into an OfflineAudioContext (tests). */
export async function createAudio(offline?: OfflineAudioContext) {
  const engine = createEngine(() => ({}), offline ? { context: offline as unknown as AudioContext } : undefined);
  const context = engine.core.context;
  await Promise.all([BassModule.load(context), MidiToCv.load(context)]);
  const strings = new BassModule(context);
  const keys = [0, 1, 2, 3].map(() => new MidiToCv(context, { voices: 1 }));
  // by hand nobody knows the slide beforehand, so it is no curve of the note: this moves the pitch of a held string, in octaves
  const bends = keys.map(() => new ConstantSourceNode(context, { offset: 0 }));
  for (const b of bends) b.start();
  // a very light valve warmth, then the cabinet: low cut, a bump, a scoop, and the small speaker's roll-off
  const drive = new Distortion(context, { distortion: 0.04 });
  const lowCut = new Filter(context, { type: "highpass", frequency: 34, Q: -1 });
  const cabinet = new Equalizer(context, {
    bands: [
      { frequency: 78, gain: 3, q: 1.1 },
      { frequency: 350, gain: -3, q: 0.8 },
      { frequency: 900, gain: 2, q: 1 },
    ],
  });
  const speaker = new Filter(context, { type: "lowpass", frequency: 3600, Q: -2 });
  const squeeze = new Compressor(context, { threshold: -20, ratio: 3, knee: 8, attack: 0.012, release: 0.18, makeup: 3 });
  const room = new Reverb(context, { decay: 0.9, preDelay: 0.012, wet: 0.07 });
  const channel = new Channel(context, { gain: 0.8 });
  for (const p of [strings, ...keys, drive, lowCut, cabinet, speaker, squeeze, room, channel]) engine.core.register(p);
  await Promise.all([drive.ready, squeeze.ready, room.ready]);
  engine.core.defineGraph(() => [
    ...keys.flatMap((k, i) => {
      const j = strings.jacks as Record<string, (typeof strings.jacks)["gate0"]>;
      return [
        [k.jacks.gate, j["gate" + i]!] as const,
        [k.jacks.pitch, j["pitch" + i]!] as const,
        [k.jacks.velocity, j["velocity" + i]!] as const,
        [k.jacks.timbre, j["short" + i]!] as const,
      ];
    }),
    ...bends.map((b, i) => [b, (strings.jacks as Record<string, (typeof strings.jacks)["pitch0"]>)["pitch" + i]!] as const),
    [strings.jacks.out, drive],
    [drive, lowCut],
    [lowCut, cabinet],
    [cabinet, speaker],
    [speaker, squeeze],
    [squeeze, room],
    [room, channel],
    [channel, context.destination],
  ]);

  const clock = new Clock({ context, bpm: 92 });
  const clips = keys.map((instrument) => new MidiClip([], { instrument }));
  for (const clip of clips) clock.attach(clip);

  /** Hand the plan to the four clips, in beats of its tempo. */
  function setPlan(plan: Plan) {
    const beat = plan.bpm / 60;
    const inBeats = (e?: NoteExpression) => e && { pitch: e.pitch?.map((p) => ({ time: p.time * beat, value: p.value })) };
    clock.bpm.value = plan.bpm;
    const list = strokes(plan);
    clips.forEach((clip, i) =>
      clip.setNotes(
        list
          .filter((s) => s.string === i)
          .map((s) => ({
            pitch: s.midi,
            velocity: s.velocity,
            start: s.on * beat,
            duration: (s.end - s.on) * beat,
            // Timbre carries advance notice of a clipped stroke. Manual notes use actual release time.
            expression: { ...inBeats(s.expression), timbre: [{ time: 0, value: s.end - s.on < 0.145 ? 1 : 0 }] },
          })),
      ),
    );
  }

  /** What each string holds by hand. */
  const held: (number | undefined)[] = [];
  /** By hand, now: lets go of a string. */
  function release(string: number) {
    if (held[string] === undefined) return;
    const now = context.currentTime;
    keys[string]!.noteOff(held[string]!, now);
    held[string] = undefined;
    // the damped string no longer listens to the pitch: straight again in time for the next pluck
    bends[string]!.offset.setValueAtTime(0, now + 0.003);
  }
  /** By hand, now: plucks a string. One still held is let go first, so that its gate falls and rises again. */
  function pluck(string: number, midi: number, velocity: number) {
    const again = held[string] !== undefined;
    release(string);
    held[string] = midi;
    keys[string]!.noteOn(midi, { velocity, when: context.currentTime + (again ? 0.008 : 0) });
  }
  /** By hand, now: the finger on a held string goes to another fret, at once (a hammer-on or pull-off) or in about `glide` seconds (a slide). */
  function move(string: number, midi: number, glide = 0) {
    if (held[string] === undefined) return;
    const octaves = (midi - held[string]!) / 12;
    if (glide) bends[string]!.offset.setTargetAtTime(octaves, context.currentTime, glide / 3);
    else bends[string]!.offset.setValueAtTime(octaves, context.currentTime);
  }

  return { engine, context, strings, keys, channel, clock, clips, setPlan, pluck, move, release };
}
