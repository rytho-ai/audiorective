// The sound path: MidiToCv -> DrawnVco -> Env/Vca -> VoiceProbe -> VoiceMix -> Distortion -> FeedbackDelay -> Channel; drums (Sampler) join at the Channel.
import { Sampler, VoiceMix, defineGraph, defineModule, dsp, jack } from "@audiorective/core";
import { Distortion, FeedbackDelay, Channel } from "@audiorective/effects";
import { MidiToCv } from "@audiorective/midi/web";
import { Env, Vca } from "@audiorective/synth";
import { DrawnVco } from "./voice";
import { toTable } from "./wave";

export const VOICES = 12;
export const NOTES = [0, 48, 50, 52, 55, 57, 60]; // slot 0 = off, then C D E G A Ċ (C3 upward)

/** Passes its voices through and reports, per voice, whether it is sounding (|x| > 1e-4 within the last 20 ms). */
export const VoiceProbe = defineModule({
  type: "voice-probe",
  title: "Voice probe",
  params: {},
  jacks: { in: jack.audioIn({ voices: true }), out: jack.audioOut({ voices: true }) },
  dsp: dsp({
    state: () => ({ hold: 0, on: -1 }),
    sample({ inputs, outputs, state, sampleRate, voice, report }) {
      const x = inputs.in;
      outputs.out = x;
      if (x > 1e-4 || x < -1e-4) state.hold = Math.floor(sampleRate * 0.02);
      else if (state.hold > 0) state.hold--;
      const on = state.hold > 0 ? 1 : 0;
      if (on !== state.on) {
        state.on = on;
        report({ ["v" + voice]: on });
      }
    },
  }),
});

/** Counts output jumps that are both large and 1.6x bigger than anything in the last ~1 s (2.2x, > 0.12: a live click flag; blind on steep edges, see the lab for the exact test). */
export const ClickMeter = defineModule({
  type: "click-meter",
  title: "Click meter",
  params: {},
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  dsp: dsp({
    state: () => ({ prev: 0, base: 0, n: 0 }),
    sample({ inputs, outputs, state, sampleRate, report }) {
      const x = inputs.in;
      outputs.out = x;
      const j = Math.abs(x - state.prev);
      state.prev = x;
      if (j > 0.12 && j > 2.2 * state.base) {
        state.n++;
        report({ n: state.n });
      }
      state.base = Math.max(j, state.base * (1 - 1 / (1.0 * sampleRate)));
    },
  }),
});

function bakedBuffer(ctx: BaseAudioContext, seconds: number, fn: (t: number, i: number) => number): AudioBuffer {
  const buf = new AudioBuffer({ length: Math.round(seconds * ctx.sampleRate), sampleRate: ctx.sampleRate });
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = fn(i / ctx.sampleRate, i);
  return buf;
}

export interface SynthOptions {
  sampleRate?: number;
}

export class Synth {
  readonly keys: InstanceType<typeof MidiToCv>;
  readonly vco: InstanceType<typeof DrawnVco>;
  readonly env: InstanceType<typeof Env>;
  readonly vca: InstanceType<typeof Vca>;
  readonly probe: InstanceType<typeof VoiceProbe>;
  readonly mix: InstanceType<typeof VoiceMix>;
  readonly meter: InstanceType<typeof ClickMeter>;
  readonly drive: Distortion;
  readonly delay: FeedbackDelay;
  readonly channel: Channel;
  readonly kick: Sampler;
  readonly hat: Sampler;
  tableSets = 0;
  tablesLive = 1; // the table is replaced in place (the library keeps at most the table and the one it fades to)
  notesOn = 0;
  notesOff = 0;
  drumsHit = 0;

  private constructor(readonly context: BaseAudioContext) {
    const v = { voices: VOICES };
    this.keys = new MidiToCv(context, v);
    this.vco = new DrawnVco(context, v);
    this.env = new Env(context, { ...v, params: { attack: 0.003, decay: 0.5, sustain: 0, release: 0.03 } });
    this.vca = new Vca(context, { ...v, params: { level: 0, cv: 1 } });
    this.probe = new VoiceProbe(context, v);
    this.meter = new ClickMeter(context);
    this.mix = new VoiceMix(context, { ...v, params: { level: 0.35 } });
    this.drive = new Distortion(context, { distortion: 0.27 });
    this.delay = new FeedbackDelay(context, { delayTime: 0.19, feedback: 0.3, tone: 5000, wet: 0.2 });
    this.channel = new Channel(context, { gain: 0.66 });
    const kickBuf = bakedBuffer(context, 0.35, (t) => Math.sin(2 * Math.PI * (45 * t + (70 * (1 - Math.exp(-30 * t))) / 30)) * Math.exp(-9 * t));
    let seed = 7;
    const hatBuf = bakedBuffer(context, 0.06, (t, i) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 4294967296 - 0.5) * 2 * Math.exp(-70 * t) * (i % 2 ? 1 : 0.6);
    });
    this.kick = new Sampler(context, { sound: kickBuf, polyphony: 4 });
    this.hat = new Sampler(context, { sound: hatBuf, polyphony: 4, volume: 0.07 });
    defineGraph(
      () => [
        [this.keys.jacks.pitch, this.vco.jacks.pitch],
        [this.keys.jacks.gate, this.env.jacks.gate],
        [this.env.jacks.env, this.vca.jacks.cv],
        [this.vco.jacks.out, this.vca.jacks.in],
        [this.vca.jacks.out, this.probe.jacks.in],
        [this.probe.jacks.out, this.mix.jacks.in],
        [this.mix.jacks.left, this.drive],
        [this.mix.jacks.right, this.drive],
        [this.drive, this.delay],
        [this.delay, this.channel],
        [this.kick, this.channel],
        [this.hat, this.channel],
        [this.channel, this.meter.jacks.in],
        [this.meter.jacks.out, context.destination],
      ],
      { context },
    );
  }

  static async create(context: BaseAudioContext): Promise<Synth> {
    await Promise.all([
      MidiToCv.load(context),
      DrawnVco.load(context),
      Env.load(context),
      Vca.load(context),
      VoiceProbe.load(context),
      ClickMeter.load(context),
      VoiceMix.load(context),
    ]);
    const s = new Synth(context);
    await Promise.all([s.drive.ready, s.delay.ready]);
    return s;
  }

  /** Replace the played wave while notes sound. The library crossfades over `fade` seconds; resolves with the frame it starts on. */
  async setWave(cycle: Float32Array, at?: number, fade?: number): Promise<{ frame: number; late: boolean }> {
    this.tableSets++;
    return this.vco.tables.wave.set(toTable(cycle), { at, fade, transfer: true });
  }

  private offs: { n: number; at: number }[] = [];
  /**
   * One note. MidiToCv allocates a voice when noteOn/noteOff are *called*, in call order, not at their `when`: a note-off
   * called right after its note-on frees the voice for the next call even though it is seconds away. So the note-off is
   * queued and called by flushOffs() when it is about to be due; overlapping notes then get their own voices.
   */
  note(slot: number, when: number, dur: number, velocity = 0.9): void {
    const n = NOTES[slot];
    if (!n) return;
    this.keys.noteOn(n, { when, velocity });
    this.offs.push({ n, at: when + dur });
    this.notesOn++;
  }
  /** Call the note-offs due before `horizon` (context seconds). */
  flushOffs(horizon: number): void {
    this.offs.sort((a, b) => a.at - b.at);
    while (this.offs.length && this.offs[0].at <= horizon) {
      const o = this.offs.shift()!;
      this.keys.noteOff(o.n, o.at);
      this.notesOff++;
    }
  }
  get offsPending() {
    return this.offs.length;
  }
  playKick(when: number) {
    this.kick.trigger({ when, velocity: 0.9 });
    this.drumsHit++;
  }
  playHat(when: number) {
    this.hat.trigger({ when, velocity: 0.7 });
    this.drumsHit++;
  }
  /** Voices sounding, measured from the output of each voice's VCA. */
  get clickCount(): number {
    return Number(this.meter.state.value.n ?? 0);
  }
  get sounding(): number {
    let n = 0;
    for (const [k, v] of Object.entries(this.probe.state.value)) if (k[0] === "v" && v === 1) n++;
    return n;
  }
}
