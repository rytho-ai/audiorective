// engine/hand.ts: plays a gesture (engine/scratch.ts) on a deck. The deck itself runs on unheard behind its gate, so when the hand lets go
// the record is where it would have been and the beat has not moved.
import { cell } from "@audiorective/core";
import type { LivePlayer } from "@audiorective/player";
import { renderGesture, type Gesture } from "./scratch";

/** seconds in which the deck's own sound goes and comes back */
const GATE = 0.0015;

export class Hand {
  /** the gesture that plays now */
  readonly on = cell<Gesture | null>(null);
  private start = 0;
  /** the deck is about to be stopped: do not let it be heard after the gesture */
  private shutAfter = false;
  private playing: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly deck: LivePlayer,
    private readonly gate: GainNode,
    private readonly into: AudioNode,
  ) {}

  /** make the sound of a gesture ahead of time; null without a track */
  render(g: Gesture): AudioBuffer | null {
    const track = this.deck.buffer;
    if (!track) return null;
    const channels = Array.from({ length: track.numberOfChannels }, (_, i) => track.getChannelData(i));
    const sound = renderGesture(channels, track.sampleRate, g);
    const out = new AudioBuffer({ length: Math.max(1, sound[0]!.length), numberOfChannels: sound.length, sampleRate: track.sampleRate });
    sound.forEach((x, i) => out.copyToChannel(x, i));
    return out;
  }
  /** put the hand on the record at context time `when` */
  play(g: Gesture, sound: AudioBuffer, when: number) {
    this.stop();
    const now = this.ctx.currentTime;
    const gain = new GainNode(this.ctx);
    const source = new AudioBufferSourceNode(this.ctx, { buffer: sound });
    source.connect(gain).connect(this.into);
    source.start(Math.max(now, when), Math.max(0, now - when));
    source.onended = () => {
      gain.disconnect();
      if (this.playing?.source === source) this.letGo();
    };
    this.playing = { source, gain };
    this.start = when;
    if (this.deck.cells.playing.value) {
      this.gate.gain.setTargetAtTime(0, Math.max(now, when), GATE);
      this.gate.gain.setTargetAtTime(1, when + g.duration - 0.004, GATE);
    }
    this.on.value = g;
  }
  /** keep the deck's own sound shut after the gesture, until `release`: it is about to be stopped */
  stayShut() {
    this.shutAfter = true;
    this.gate.gain.cancelScheduledValues(this.ctx.currentTime);
    this.gate.gain.setTargetAtTime(0, Math.max(this.ctx.currentTime, this.start), GATE);
  }
  /** let the deck be heard again */
  release() {
    this.shutAfter = false;
    if (!this.playing) this.letGo();
  }
  /** take the hand off now; the deck goes on */
  stop() {
    this.shutAfter = false;
    const p = this.playing;
    if (!p) return;
    const now = this.ctx.currentTime;
    p.gain.gain.setTargetAtTime(0, now, GATE);
    p.source.stop(now + 0.02);
    this.letGo();
  }
  private letGo() {
    this.playing = null;
    this.on.value = null;
    if (this.shutAfter) return;
    this.gate.gain.cancelScheduledValues(this.ctx.currentTime);
    this.gate.gain.setTargetAtTime(1, this.ctx.currentTime, GATE);
  }
  /** where the hand holds the record at context time `t`; null while no hand is on it */
  positionAt(t: number): number | null {
    const g = this.on.value;
    return g && t >= this.start && t < this.start + g.duration ? g.positionAt(t - this.start) : null;
  }
  /** whether the hand has the fader open at context time `t`; null while no hand is on the record */
  openAt(t: number): boolean | null {
    const g = this.on.value;
    const s = t - this.start;
    return g && s >= 0 && s < g.duration ? !g.shut.some(([a, b]) => s >= a && s < b) : null;
  }
}
