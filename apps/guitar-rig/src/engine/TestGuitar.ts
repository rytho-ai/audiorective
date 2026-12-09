import { AudioProcessor, BufferPlayer, Sampler, type Param } from "@audiorective/core";
import { PLUCK_NOTES, pluckNote, riffLoop, type NoteName } from "./dsp";

/** The deterministic test input: Karplus-Strong plucks and a fixed riff loop, both computed from seeds at the context's rate. */
export class TestGuitar extends AudioProcessor<Record<never, never>, Record<never, never>> {
  private readonly out: GainNode;
  private readonly sampler: Sampler;
  private readonly player: BufferPlayer;
  private readonly notes = new Map<NoteName, AudioBuffer>();
  private next = 0;
  private riffOn = false;
  private riffBuffer: AudioBuffer;

  constructor(context: BaseAudioContext) {
    const out = new GainNode(context);
    const sampler = new Sampler(context, { polyphony: 6, release: 0.03 });
    const player = new BufferPlayer(context, { loop: true });
    super(context, () => ({ latency: 0 }));
    this.out = out;
    this.sampler = sampler;
    this.player = player;
    this.riffBuffer = TestGuitar.toBuffer(context, riffLoop(context.sampleRate));
    player.buffer = this.riffBuffer;
    this.defineGraph(() => [
      [sampler, out],
      [player, out],
    ]);
  }

  private static toBuffer(context: BaseAudioContext, data: Float32Array): AudioBuffer {
    const b = context.createBuffer(1, data.length, context.sampleRate);
    b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    return b;
  }

  get output(): GainNode {
    return this.out;
  }

  /** The riff loop's length in seconds. */
  get riffSeconds(): number {
    return this.riffBuffer.duration;
  }

  /** One open-string note; with no argument the next one in the cycle. Returns the note played. */
  pluck(note?: NoteName, when?: number): NoteName {
    const name = note ?? PLUCK_NOTES[this.next++ % PLUCK_NOTES.length]!;
    let buf = this.notes.get(name);
    if (!buf) {
      buf = TestGuitar.toBuffer(this.context, pluckNote(name, this.context.sampleRate));
      this.notes.set(name, buf);
    }
    this.sampler.sound = buf;
    this.sampler.trigger(when === undefined ? {} : { when });
    return name;
  }

  /** Start the riff loop (from its first note) or fade it out over 40 ms. */
  setRiff(on: boolean, when = this.context.currentTime): void {
    if (on === this.riffOn) return;
    this.riffOn = on;
    const v = this.player.params.volume;
    if (on) {
      v.cancelScheduledValues(when);
      v.setValueAtTime(1, when);
      this.player.start(when);
    } else {
      v.cancelScheduledValues(when);
      v.setValueAtTime(1, when);
      v.linearRampToValueAtTime(0, when + 0.04);
      this.player.stop(when + 0.05);
    }
  }

  override dispose(): void {
    this.sampler.dispose();
    this.player.dispose();
    super.dispose();
  }
}

export type { Param };
