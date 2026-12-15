/** Demo-owned note audition, separate from MIDI data and piano-roll views.
 * Reads: core AudioProcessor for graph/lifecycle; pure MIDI types for caller data.
 */
import { AudioProcessor, type SchedulableParam } from "@audiorective/core";
import { compileMidiPlaybackEvents, type MidiNote, type MidiRange, type MidiData, type MidiPlaybackSource } from "@audiorective/midi";
import { planMidiVoices } from "./voice-plan";
/** The demo plays at a fixed tempo: positions, selections and note times are beats, audio is scheduled in seconds. */
export const DEMO_BPM = 120;
const SECONDS_PER_BEAT = 60 / DEMO_BPM;
export type Note = MidiNote;
export type Range = MidiRange;
export type State = MidiData & Readonly<{ selection: MidiRange | null; source?: MidiPlaybackSource | null }>;
type Pass = { time: number; offset: number; end: number };

class DemoMidiAuditioner extends AudioProcessor<{ volume: SchedulableParam }, {}> {
  private voices = new Set<{ osc: OscillatorNode; gain: GainNode }>();
  private command = 0;
  private anchor: Pass | null = null;
  private next: Pass | null = null;
  private timer = 0;
  private looping = false;
  private readonly live = new Map<number, { osc: OscillatorNode; gain: GainNode }>();
  private held = 0;
  private dead = false;
  private readonly gain: GainNode;
  constructor(
    private readonly liveContext: AudioContext,
    private readonly read: () => State,
  ) {
    const gain = new GainNode(liveContext);
    super(liveContext, ({ param }) => ({ params: { volume: param({ default: 1, bind: gain.gain }) }, cells: {} }));
    this.gain = gain;
  }
  get output(): GainNode {
    return this.gain;
  }
  /** The pass being heard: a looped pass is queued a moment ahead and takes over when its start time arrives. */
  private current(): Pass | null {
    if (this.next && this.context.currentTime >= this.next.time) {
      this.anchor = this.next;
      this.next = null;
    }
    return this.anchor;
  }
  get position(): number {
    const pass = this.current();
    return pass ? Math.min(pass.end, pass.offset + Math.max(0, this.context.currentTime - pass.time) / SECONDS_PER_BEAT) : this.held;
  }
  get isPlaying(): boolean {
    const pass = this.current();
    return !!pass && (this.looping || this.context.currentTime < pass.time + (pass.end - pass.offset) * SECONDS_PER_BEAT);
  }
  /** While true, playback repeats the playing range, reading the notes again for every pass (so a recording is heard on the next lap). */
  get loop(): boolean {
    return this.looping;
  }
  set loop(on: boolean) {
    this.looping = on;
  }
  get activeVoices(): number {
    return this.voices.size;
  }
  pause(): void {
    ++this.command;
    this.held = this.position;
    this.anchor = null;
    this.next = null;
    clearInterval(this.timer);
    for (const voice of this.voices) {
      voice.osc.onended = null;
      try {
        voice.osc.stop();
      } catch {}
      voice.osc.disconnect();
      voice.gain.disconnect();
    }
    this.voices.clear();
  }
  async play(): Promise<void> {
    if (this.dead) return;
    this.pause();
    const token = this.command;
    await this.liveContext.resume();
    if (this.dead || token !== this.command) return;
    const range = this.range();
    if (!range) return;
    const offset = this.held >= range.start && this.held < range.end ? this.held : range.start;
    const time = this.context.currentTime + 0.03;
    this.anchor = { time, offset, end: range.end };
    this.schedule(this.anchor);
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.queue(), 20);
  }
  private range(): MidiRange | null {
    const state = this.read(),
      range = state.selection ?? { start: 0, end: state.duration };
    return range.end > range.start ? range : null;
  }
  /** Queue the next lap shortly before the current one ends. */
  private queue(): void {
    const pass = this.current();
    if (!pass || !this.looping || this.next || this.dead) return;
    const end = pass.time + (pass.end - pass.offset) * SECONDS_PER_BEAT;
    if (this.context.currentTime + 0.12 < end) return;
    const range = this.range();
    if (!range) return;
    this.next = { time: end, offset: range.start, end: range.end };
    this.schedule(this.next);
  }
  private schedule({ time, offset, end }: Pass): void {
    const state = this.read();
    const messages = compileMidiPlaybackEvents(state.source ?? { events: [] }, state);
    const planned = planMidiVoices(messages, state.duration);
    for (const note of planned) {
      const start = Math.max(note.start, offset),
        stop = Math.min(note.end, end);
      if (stop <= start) continue;
      const when = time + (start - offset) * SECONDS_PER_BEAT,
        length = (stop - start) * SECONDS_PER_BEAT,
        osc = new OscillatorNode(this.context, { type: "sine", frequency: 440 * 2 ** ((note.pitch - 69) / 12) }),
        gain = new GainNode(this.context),
        voice = { osc, gain };
      const level = note.velocity * 0.15,
        fade = Math.min(0.003, length / 4);
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(level, when + fade);
      gain.gain.setValueAtTime(level, when + length - fade);
      gain.gain.linearRampToValueAtTime(0, when + length);
      osc.connect(gain);
      gain.connect(this.gain);
      this.voices.add(voice);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
        this.voices.delete(voice);
      };
      osc.start(when);
      osc.stop(when + length);
    }
  }
  /** A key pressed now: the same sine voice as playback, held until `noteOff`. */
  noteOn(pitch: number, velocity = 0.8): void {
    if (this.dead) return;
    this.noteOff(pitch);
    void this.liveContext.resume();
    const now = this.context.currentTime,
      osc = new OscillatorNode(this.context, { type: "sine", frequency: 440 * 2 ** ((pitch - 69) / 12) }),
      gain = new GainNode(this.context);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(velocity * 0.15, now + 0.003);
    osc.connect(gain);
    gain.connect(this.gain);
    osc.start(now);
    this.live.set(pitch, { osc, gain });
  }
  noteOff(pitch: number): void {
    const voice = this.live.get(pitch);
    if (!voice) return;
    this.live.delete(pitch);
    const now = this.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + 0.06);
    voice.osc.onended = () => {
      voice.osc.disconnect();
      voice.gain.disconnect();
    };
    voice.osc.stop(now + 0.07);
  }
  seek(beat: number): void {
    const active = this.isPlaying;
    this.pause();
    this.held = Math.max(0, Math.min(this.read().duration, beat));
    if (active) void this.play();
  }
  override dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.pause();
    for (const pitch of [...this.live.keys()]) this.noteOff(pitch);
    this.gain.disconnect();
    super.dispose();
  }
}
export function createAuditioner(context: AudioContext, output: AudioNode, read: () => State): Auditioner {
  const player = new DemoMidiAuditioner(context, read);
  player.output.connect(output);
  return player;
}
export interface Auditioner {
  /** Repeat the playing range while true. */
  loop: boolean;
  /** Sound a key now, apart from playback. */
  noteOn(pitch: number, velocity?: number): void;
  noteOff(pitch: number): void;
  play(): Promise<void>;
  pause(): void;
  seek(beat: number): void;
  readonly position: number;
  readonly isPlaying: boolean;
  dispose(): void;
}
export type Dependencies = { context: AudioContext; output: AudioNode; makeAuditioner(read: () => State): Auditioner };
export type MidiApp = {
  load(bytes: ArrayBuffer | Uint8Array): void;
  getState(): State;
  setSelection(range: Range | null): void;
  editNote(id: string, patch: Partial<Pick<Note, "pitch" | "velocity" | "start" | "duration">>): void;
  play(): Promise<void>;
  pause(): void;
  seek(beat: number): void;
  readonly position: number;
  readonly isPlaying: boolean;
  dispose(): void;
};
