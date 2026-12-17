import { tine } from "./piano";
import { AudioProcessor } from "@audiorective/core";
import { loopSeconds, notes, type LoopDisplay } from "../remix";

/** One bell per key. Silence after its decay fills out the same period as the decks. */
function bell(ctx: BaseAudioContext, midi: number) {
  const sr = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.round(sr * loopSeconds), sr);
  const samples = buffer.getChannelData(0);
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  for (let i = 0; i < sr * 1.4; i++) {
    const t = i / sr,
      phase = 2 * Math.PI * frequency * t;
    const echo = t - 0.27;
    samples[i] =
      0.145 * tine(phase, t) * Math.exp(-4.2 * t) + (echo > 0 ? 0.032 * tine(2 * Math.PI * frequency * echo, echo) * Math.exp(-5 * echo) : 0);
  }
  return buffer;
}

export class Chimes extends AudioProcessor<{}, {}> {
  private readonly bus: GainNode;
  private readonly samples: AudioBuffer[] = [];
  private readonly voices = new Map<AudioBufferSourceNode, { index: number; start: number; gain: GainNode }>();
  constructor(ctx: AudioContext) {
    super(ctx, () => ({ latency: 0 }));
    this.bus = new GainNode(ctx);
  }
  get output() {
    return this.bus;
  }
  strike(index: number, repeat: boolean) {
    const ctx = this.context;
    const buffer = (this.samples[index] ??= bell(ctx, notes[index]));
    const source = new AudioBufferSourceNode(ctx, { buffer, loop: repeat });
    const gain = new GainNode(ctx);
    source.connect(gain).connect(this.bus);
    const start = ctx.currentTime;
    this.voices.set(source, { index, start, gain });
    source.onended = () => {
      this.voices.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    source.start(start);
    if (!repeat) source.stop(start + 1.4);
  }
  levels(out: number[], display: LoopDisplay) {
    let origin = 0,
      count = 0;
    out.fill(0);
    const now = this.context.currentTime;
    for (const [source, { index, start }] of this.voices) {
      const age = source.loop ? (now - start) % source.buffer!.duration : now - start;
      const level = Math.exp(-age * 6);
      out[index] = Math.max(out[index], level);
      if (source.loop) {
        const duration = source.buffer!.duration;
        if (!count) {
          origin = start;
          display.phase = age / duration;
        }
        const mark = (display.notes[count++] ??= { index, phase: 0, level: 0 });
        mark.index = index;
        mark.phase = ((start - origin) % duration) / duration;
        mark.level = level;
      }
    }
    display.notes.length = count;
    if (!count) display.phase = 0;
  }
  clear() {
    const now = this.context.currentTime;
    for (const [source, { gain }] of this.voices) {
      gain.gain.setTargetAtTime(0, now, 0.008);
      source.stop(now + 0.05);
    }
    this.voices.clear();
  }
  override dispose() {
    this.clear();
    super.dispose();
  }
}
