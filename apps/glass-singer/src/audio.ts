/**
 * The sound. Two singers, each the simulated voice of src/voice: live through MidiToCv while someone plays, or a whole song computed ahead in
 * workers, a breath at a time, and played by a BufferPlayer that follows the clock. Both go through the same channel, room and limiter.
 */
import { BufferPlayer, createEngine, type Param } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { Channel, Compressor, Equalizer, Limiter, Reverb } from "@audiorective/effects";
import { MidiToCv } from "@audiorective/midi/web";
import { GlassSinger, type VOWEL_CHOICES } from "./voice/module";
import type { PhraseJob } from "./voice.worker";
import type { SongPlan } from "./voice/plan.js";
import type { Body } from "./voice/singer.js";
import type { Song } from "./songs";

export const BODIES = ["man", "woman"] as const satisfies readonly Body[];
export type Vowel = (typeof VOWEL_CHOICES)[number];
export interface Sung {
  buffer: AudioBuffer;
  /** Loudness, 100 values a second, 0 to 1. */
  level: Float32Array;
}

/** Runs phrases in a few workers at a time; the voice is one file, so what they compute is exactly what the live module would sing. */
const crew = {
  size: Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 2)),
  idle: [] as Worker[],
  busy: 0,
  waiting: [] as (() => void)[],
  /** null when the piece was given up while this phrase was waiting for its turn. */
  async sing(job: PhraseJob, stopped: () => boolean): Promise<{ data: Float32Array; at: number } | null> {
    while (this.busy >= this.size) await new Promise<void>((go) => this.waiting.push(go));
    if (stopped()) {
      this.waiting.shift()?.();
      return null;
    }
    this.busy++;
    const worker = this.idle.pop() ?? new Worker(new URL("./voice.worker.ts", import.meta.url), { type: "module" });
    try {
      const sung = await new Promise<{ data: Float32Array; at: number }>((resolve, reject) => {
        worker.onmessage = ({ data }) => resolve(data as { data: Float32Array; at: number });
        worker.onerror = (e) => reject(new Error(e.message || "The voice could not be loaded."));
        worker.postMessage(job);
      });
      this.idle.push(worker);
      return sung;
    } catch (error) {
      // a worker that failed once would never answer again
      worker.terminate();
      throw error;
    } finally {
      this.busy--;
      this.waiting.shift()?.();
    }
  },
};

/** Computes one singer's whole part, a breath at a time. `progress` runs after each one. */
export async function singSong(song: Song, plan: SongPlan, sampleRate: number, progress: () => void, stopped: () => boolean): Promise<Sung> {
  const buffer = new AudioBuffer({ length: Math.ceil((plan.duration + 1) * sampleRate), sampleRate, numberOfChannels: 1 });
  const out = buffer.getChannelData(0), notes = song.parts[plan.body].filter((n) => n[0]); // prettier-ignore
  await Promise.all(
    plan.phrases.map(async (phrase, index) => {
      const sung = await crew.sing({ plan, index, sampleRate }, stopped);
      if (!sung || stopped()) return;
      const { data, at } = sung;
      // a wordless "oo" stays behind the one who has the tune
      const words = notes.slice(phrase.from, phrase.to), gain = words.every((n) => n[2] === "oo") ? 0.42 : 1, from = Math.round(at * sampleRate); // prettier-ignore
      for (let k = Math.max(0, -from); k < data.length && from + k < out.length; k++) out[from + k]! += data[k]! * gain;
      progress();
    }),
  );
  return { buffer, level: loudness(out, sampleRate) };
}

/** The loudness of a finished part, for the light in the picture. */
export function loudness(data: Float32Array, sampleRate: number): Float32Array {
  const step = sampleRate / 100, level = new Float32Array(Math.floor(data.length / step)); // prettier-ignore
  for (let i = 0; i < level.length; i++) {
    let sum = 0;
    const from = Math.floor(i * step), to = Math.floor(from + step); // prettier-ignore
    for (let k = from; k < to; k++) sum += data[k]! * data[k]!;
    level[i] = Math.min(1, Math.sqrt(sum / (to - from)) / 0.3);
  }
  for (let i = 1; i < level.length; i++) level[i] = Math.max(level[i]!, level[i - 1]! * 0.88);
  return level;
}

export type Audio = Awaited<ReturnType<typeof createAudio>>;

/** `offline` builds the same room in an OfflineAudioContext, see `mix`. */
export async function createAudio(offline?: OfflineAudioContext) {
  const engine = createEngine(() => ({}), offline ? { context: offline as unknown as AudioContext } : undefined);
  const { context } = engine.core;
  await Promise.all([GlassSinger.load(context), MidiToCv.load(context)]);
  const voices = Object.fromEntries(
    BODIES.map((body) => [
      body,
      {
        singer: new GlassSinger(context, { params: { body, level: 0.6 } }),
        keys: new MidiToCv(context, { voices: 1 }),
        song: new BufferPlayer(context, { volume: 0.6 }),
        // a voice with less boom, a little more presence, and its own side of the stage
        tone: new Equalizer(context, { bands: [{ frequency: body === "man" ? 210 : 340, gain: -2.5, q: 0.8 }, { frequency: 2900, gain: body === "man" ? 2.5 : 1, q: 0.8 }, { frequency: 6800, gain: -2, q: 0.7 }] }), // prettier-ignore
        channel: new Channel(context, { pan: body === "man" ? -0.22 : 0.22, gain: body === "man" ? 1 : 0.86 }),
      },
    ]),
  ) as Record<Body, { singer: InstanceType<typeof GlassSinger>; keys: MidiToCv; song: BufferPlayer; tone: Equalizer; channel: Channel }>;
  const squeeze = new Compressor(context, { threshold: -20, ratio: 2.4, knee: 10, attack: 0.012, release: 0.22, makeup: 2 });
  const hall = new Reverb(context, { decay: 2.1, preDelay: 0.024, wet: 0.24 });
  const master = new Channel(context, { gain: 0.9 }), limiter = new Limiter(context); // prettier-ignore
  const all = [...BODIES.flatMap((b) => Object.values(voices[b])), squeeze, hall, master, limiter];
  for (const p of all) engine.core.register(p);
  await Promise.all([squeeze.ready, hall.ready, limiter.ready]);
  const graph = engine.core.defineGraph(() => [
    ...BODIES.flatMap((b) => {
      const v = voices[b];
      return [
        [v.keys.jacks.gate, v.singer.jacks.gate] as const,
        [v.keys.jacks.pitch, v.singer.jacks.pitch] as const,
        [v.keys.jacks.velocity, v.singer.jacks.velocity] as const,
        [v.singer.jacks.out, v.tone] as const,
        [v.song, v.tone] as const,
        [v.tone, v.channel] as const,
        [v.channel, squeeze] as const,
      ];
    }),
    [squeeze, hall],
    [hall, master],
    [master, limiter],
    [limiter, context.destination],
  ]);
  if (graph.refused.value.length) throw new Error("Refused cables: " + graph.refused.value.map((r) => r.reason).join(", "));

  const clock = new Clock({ context, bpm: 60 });
  // the finished parts follow the transport: a buffer has no notes for the clock to schedule, so it is started and stopped with it
  let parts: Partial<Record<Body, Sung>> = {};
  clock.attach({
    schedule() {},
    reset() {},
    transport({ type, when, beat }) {
      for (const b of BODIES) {
        const { song } = voices[b], part = parts[b]; // prettier-ignore
        if (type === "tempo") continue;
        song.stop();
        if (!part || type === "stop" || type === "pause" || (type === "seek" && clock.state.value !== "playing")) continue;
        song.buffer = part.buffer;
        const at = (beat * 60) / clock.bpm.value;
        if (at < part.buffer.duration) song.start(Math.max(when, context.currentTime), Math.max(0, at));
      }
    },
  });

  return {
    engine,
    context,
    voices,
    clock,
    master,
    set parts(next: Partial<Record<Body, Sung>>) {
      parts = next;
    },
    noteOn(body: Body, midi: number, velocity = 0.8) {
      voices[body].keys.noteOn(midi, { velocity, when: context.currentTime });
    },
    noteOff(body: Body, midi: number) {
      voices[body].keys.noteOff(midi, context.currentTime);
    },
    vowel(vowel: Vowel) {
      for (const b of BODIES) (voices[b].singer.params.vowel as Param<Vowel>).value = vowel;
    },
  };
}

/** The finished duet as it leaves the speakers, faster than it plays: for a film or a file. */
export async function mix(parts: Record<Body, Sung>, seconds: number, sampleRate: number): Promise<AudioBuffer> {
  const offline = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const audio = await createAudio(offline);
  for (const b of BODIES) {
    audio.voices[b].song.buffer = parts[b].buffer;
    audio.voices[b].song.start(0);
  }
  return offline.startRendering();
}
