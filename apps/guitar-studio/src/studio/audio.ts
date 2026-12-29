import { createMeter, type Meter, defineGraph, type GraphHandle, timeMapOf } from "@audiorective/core";
import { Chorus, Effect, EffectChain, FeedbackDelay, Limiter, Phaser, Reverb, type AnyEffect } from "@audiorective/effects";
import { Amp } from "../engine/Amp";
import { Cab } from "../engine/Cab";
import { Fuzz, Overdrive } from "../engine/pedals";
import { loadRigWorklets } from "../engine/worklets";
import { StudioStrings } from "./audio-strings";
import { StudioPlayer } from "./player";

class StudioEffect extends Effect<{}, {}> {
  constructor(ctx: BaseAudioContext, arm: { input: AudioNode; output: AudioNode }, wet = 1) {
    super(ctx, arm, () => ({ params: {}, cells: {}, latency: 0 }), { wet });
  }
}

const IDS = ["overdrive", "distortion", "chorus", "phaser", "delay", "reverb"];
const OPEN = [82.4069, 110, 146.8324, 195.9977, 246.9417, 329.6276];
const clamp = (v: number) => Math.max(0, Math.min(1, v));
/** What brings the recorded rig up to the level of other apps. A clean amp is far quieter than a driven one, so each tone (clean, crunch, high gain) has its own; pedals still push it. */
const loudness = (mode: number) => (mode < 0.25 ? 10 : mode < 0.75 ? 3.2 : 2.8);

/** Public consumer boundary: controls are normalized; frets are absolute semitones. */
export class StudioAudio {
  private context?: AudioContext;
  /** Plays the demo, a recorded loop and the rhythm round. Set once `start()` resolves. */
  player!: StudioPlayer;
  private starting?: Promise<void>;
  private strings!: StudioStrings;
  private amp!: Amp;
  private cab!: Cab;
  private chain!: EffectChain;
  private effects = new Map<string, AnyEffect>();
  private taps = new Map<string, Meter>();
  private graph?: GraphHandle;
  private presence!: BiquadFilterNode;
  private micFilter!: BiquadFilterNode;
  private micGain!: GainNode;
  private loud!: GainNode;
  private limiter!: Limiter;
  private room!: Reverb;
  private distortion!: Fuzz;
  private distortionTone!: BiquadFilterNode;
  private phaser!: Phaser;
  private verb!: Reverb;
  private verbTone!: BiquadFilterNode;
  private values: Record<string, number> = { "amp:gain": 0.35, mode: 0, distance: 0.2, angle: 0 };

  start(): Promise<void> {
    if (this.starting) return this.starting;
    this.context = new AudioContext({ latencyHint: "interactive" });
    // resume must be requested synchronously inside the first user gesture.
    const resumed = this.context.resume();
    this.starting = this.build(this.context, resumed).catch(async (error) => {
      await this.dispose();
      this.starting = undefined;
      throw error;
    });
    return this.starting;
  }
  private async build(ctx: AudioContext, resumed: Promise<void>) {
    await Promise.all([resumed, loadRigWorklets(ctx), StudioStrings.load(ctx)]);
    this.strings = new StudioStrings(ctx);
    this.player = new StudioPlayer(ctx, this);
    this.amp = new Amp(ctx);
    this.cab = new Cab(ctx);
    const od = new Overdrive(ctx),
      chorus = new Chorus(ctx);
    this.distortion = new Fuzz(ctx);
    this.distortionTone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 4500 });
    this.distortion.output.connect(this.distortionTone);
    const distortion = new StudioEffect(ctx, { input: this.distortion.input, output: this.distortionTone });
    this.phaser = new Phaser(ctx, { wet: 0.5, feedback: 0.2 });
    const delay = new FeedbackDelay(ctx, { delayTime: 0.28, feedback: 0.3, wet: 0.25 });
    this.verb = new Reverb(ctx, { decay: 2, wet: 1 });
    this.verbTone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 6500 });
    this.verb.output.connect(this.verbTone);
    const reverb = new StudioEffect(ctx, { input: this.verb.input, output: this.verbTone }, 0.2);
    const list: AnyEffect[] = [od, distortion, chorus, this.phaser, delay, reverb];
    IDS.forEach((id, i) => {
      this.effects.set(id, list[i]);
      list[i].params.bypass.value = true;
    });
    this.chain = new EffectChain(ctx, list);
    this.presence = new BiquadFilterNode(ctx, { type: "highshelf", frequency: 2200, gain: 0 });
    this.micFilter = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 16000 });
    this.micGain = new GainNode(ctx, { gain: 0.8 });
    this.room = new Reverb(ctx, { decay: 0.6, wet: 0.08 });
    this.loud = new GainNode(ctx, { gain: loudness(0) });
    this.limiter = new Limiter(ctx, { threshold: -1.5, release: 0.12 });
    const pickup = new GainNode(ctx, { gain: 0.7 });
    this.graph = defineGraph(
      () => [
        ...this.strings.outputs.map((output) => [output, pickup] as const),
        [pickup, this.chain],
        [this.chain, this.amp],
        [this.amp, this.presence],
        [this.presence, this.cab],
        [this.cab, this.micFilter],
        [this.micFilter, this.room],
        [this.room, this.micGain],
        [this.micGain, this.loud],
        [this.loud, this.limiter],
        [this.limiter, ctx.destination],
      ],
      { context: ctx },
    );
    const tap = (id: string, node: AudioNode) => this.taps.set(id, createMeter(ctx, node, { rate: 60 }));
    this.strings.outputs.forEach((n, i) => tap(`string${i}`, n));
    tap("pickup", pickup);
    this.effects.forEach((fx, id) => tap(id, fx.output));
    tap("amp", this.amp.output);
    tap("speaker", this.presence);
    tap("mic", this.micGain);
    await Promise.all([
      ...[...this.taps.values()].map((m) => m.ready),
      ...list.map((fx) => fx.ready),
      this.room.ready,
      this.limiter.ready,
      this.strings.settled(),
      this.amp.settled(),
    ]);
    this.set("amp:gain", 0.35);
    this.set("amp:master", 0.7);
  }
  /** AudioContext time now, in seconds. */
  get now(): number {
    return this.context?.currentTime ?? 0;
  }
  /** AudioContext time the listener is hearing now, to compare with a `when`. */
  get heard(): number {
    return this.context ? timeMapOf(this.context).heard : 0;
  }
  /** Runs `callback` when a sound scheduled for `when` is heard. Returns a function that cancels it. */
  atHeard(when: number, callback: () => void): () => void {
    return timeMapOf(this.context!).atHeard(when, callback);
  }
  /** `when` is AudioContext seconds; without it the string sounds at once. */
  pluck(string: number, fret: number, velocity: number, when?: number) {
    if (!this.strings || !Number.isInteger(string) || !OPEN[string] || !Number.isFinite(fret)) return;
    this.strings.send({ kind: "pluck", string, hz: OPEN[string] * 2 ** (fret / 12), velocity: clamp(velocity), when });
  }
  pitch(string: number, fret: number, when?: number) {
    if (!this.strings || !Number.isInteger(string) || !OPEN[string] || !Number.isFinite(fret)) return;
    this.strings.send({ kind: "pitch", string, hz: OPEN[string] * 2 ** (fret / 12), when });
  }
  mute() {
    this.strings?.send({ kind: "mute" });
  }
  toggle(id: string, on: boolean) {
    const fx = this.effects.get(id);
    if (fx) fx.params.bypass.value = !on;
  }
  reorder(order: string[]) {
    if (!this.chain) return;
    const unique = [...new Set(order.filter((id) => this.effects.has(id)))];
    IDS.forEach((id) => {
      if (!unique.includes(id)) unique.push(id);
    });
    unique.forEach((id, i) => {
      const effect = this.effects.get(id)!;
      if (this.chain.cells.effects.value[i] !== effect) this.chain.move(effect, i);
    });
  }
  set(key: string, value: number) {
    if (!this.context || !this.strings || !Number.isFinite(value)) return;
    const v = clamp(value),
      t = this.context.currentTime;
    this.values[key] = v;
    if (["voicing", "pickup", "pluck", "damping", "mute"].includes(key)) {
      this.strings.send({ kind: "set", key, value: v });
      return;
    }
    if (key === "micX") {
      this.cab.params.position.value = Math.abs(v - 0.5) * 2;
      return;
    }
    if (key === "distance" || key === "angle") {
      const d = this.values.distance ?? 0.2,
        a = this.values.angle ?? 0;
      this.micGain.gain.setTargetAtTime((1 - 0.6 * d) * (1 - 0.4 * a), t, 0.02);
      this.micFilter.frequency.setTargetAtTime(16000 - 10500 * a - 2000 * d, t, 0.02);
      this.room.params.wet.value = 0.04 + 0.6 * d;
      return;
    }
    if (key === "mode") this.loud.gain.setTargetAtTime(loudness(v), t, 0.02);
    if (key === "amp:gain" || key === "mode") {
      this.amp.params.gain.value = Math.min(10, (this.values["amp:gain"] ?? 0.35) * 4 + (this.values.mode ?? 0) * 6);
      return;
    }
    if (key === "amp:presence") {
      this.presence.gain.setTargetAtTime(v * 16 - 8, t, 0.02);
      return;
    }
    if (key === "amp:master") {
      this.amp.params.master.value = v * 10;
      return;
    }
    if (key === "amp:bass" || key === "amp:middle" || key === "amp:treble") {
      this.amp.params[key.slice(4) as "bass" | "middle" | "treble"].value = v * 24 - 12;
      return;
    }
    const [id, name] = key.split(":");
    const fx = this.effects.get(id);
    if (!fx) return;
    const p = fx.params as unknown as Record<string, { value: number }>;
    if (name === "mix") {
      fx.params.wet.value = v;
      return;
    }
    if (id === "overdrive" && p[name]) p[name].value = v * 10;
    if (id === "distortion") {
      if (name === "gain") this.distortion.params.fuzz.value = v * 10;
      if (name === "volume") this.distortion.params.volume.value = v * 10;
      if (name === "filter") this.distortionTone.frequency.setTargetAtTime(800 * 12 ** v, t, 0.02);
    }
    if (id === "chorus") {
      if (name === "rate") p.rate.value = 0.1 + v * 4;
      if (name === "depth") p.depth.value = v * 6;
    }
    if (id === "phaser") {
      if (name === "speed") this.phaser.params.frequency.value = 0.1 + v * 6;
      if (name === "feedback") this.phaser.params.feedback.value = v * 0.75;
    }
    if (id === "delay") {
      if (name === "time") p.delayTime.value = 0.06 + v * 0.74;
      if (name === "feedback") p.feedback.value = v * 0.85;
    }
    if (id === "reverb") {
      if (name === "decay") this.verb.params.decay.value = 0.2 + v * 5;
      if (name === "tone") this.verbTone.frequency.setTargetAtTime(800 * 16 ** v, t, 0.02);
    }
  }
  levels(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [id, meter] of this.taps) result[id] = clamp(meter.rms * 3);
    return result;
  }
  /** Release the browser context when the studio is removed. */
  async dispose() {
    for (const meter of this.taps.values()) meter.dispose();
    this.taps.clear();
    this.graph?.dispose();
    this.room?.dispose();
    this.limiter?.dispose();
    this.verb?.dispose();
    this.distortion?.dispose();
    this.strings?.dispose();
    this.chain?.dispose();
    this.amp?.dispose();
    this.cab?.dispose();
    this.player?.dispose();
    await this.context?.close();
  }
}
