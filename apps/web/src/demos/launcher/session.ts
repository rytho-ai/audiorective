import { Clock } from "@audiorective/clock";
import { ClipLauncher, type Clip, type Track } from "@audiorective/launcher";
import { buildClips, SCENE_NAMES, TRACK_KEYS, type TrackKey } from "./audio/clips";

export type ClipState = "idle" | "playing" | "queued" | "stopping";

export const BPM = 112;
const BEATS_PER_BAR = 4;

export interface LauncherSessionOptions {
  context: BaseAudioContext;
  bpm?: number;
}

/**
 * The demo's whole audio side: one `Clock`, one `ClipLauncher` attached to it and a master bus.
 * Every state the UI shows is read from the launcher's cells or the clock; nothing here keeps a parallel timer.
 */
export class LauncherSession {
  readonly clock: Clock;
  readonly launcher: ClipLauncher;
  readonly master: GainNode;
  /** Tracks in display order. */
  readonly tracks: readonly Track[];
  /** What was playing when the transport last stopped, so Play brings it back. */
  private remembered: Clip[] = [];

  constructor({ context, bpm = BPM }: LauncherSessionOptions) {
    this.clock = new Clock({ context, bpm });
    this.launcher = new ClipLauncher(buildClips(context), {
      context,
      quantize: "1m",
      scenes: SCENE_NAMES.map((name) => ({ name })),
    });
    this.clock.attach(this.launcher);
    this.tracks = TRACK_KEYS.map((key) => this.launcher.tracks[key]!);

    // Three tracks can stack, so a master gain and a limiter sit before the speakers.
    this.master = new GainNode(context, { gain: 0.7 });
    const limiter = new DynamicsCompressorNode(context, { threshold: -6, ratio: 12 });
    this.master.connect(limiter).connect(context.destination);
    for (const track of this.tracks) track.connect(this.master);
  }

  get context(): BaseAudioContext {
    return this.launcher.context;
  }

  get running(): boolean {
    return this.clock.state.value === "playing";
  }

  clip(track: number, slot: number): Clip {
    const clip = this.tracks[track]?.clips[slot];
    if (!clip) throw new RangeError(`No clip at track ${track}, slot ${slot}.`);
    return clip;
  }

  /** Runs a launch command. A stopped transport gets the command first, so what was asked for starts exactly on the first beat, then the transport starts. */
  private launch(command: () => void): void {
    if (this.context instanceof AudioContext) void this.context.resume();
    command();
    if (!this.running) this.clock.play(); // play(), never start(): start() would reset a transport that is already playing
  }

  launchClip(track: number, slot: number): void {
    const clip = this.clip(track, slot);
    const t = this.tracks[track]!;
    // A playing clip with nothing waiting already is what the tap asked for.
    if (t.playing.value === clip && !t.queued.value) return;
    this.launch(() => clip.launch());
  }

  launchScene(slot: number): void {
    this.launch(() => this.launcher.launchScene(slot));
  }

  stopTrack(track: number): void {
    this.tracks[track]?.stop();
  }

  /** Play starts what ran last (or scene one); Stop silences everything at once. */
  toggle(): void {
    if (this.running) {
      this.remembered = [...this.launcher.playing.value];
      this.clock.stop();
      return;
    }
    if (this.remembered.length === 0) this.launchScene(0);
    else this.launch(() => this.remembered.forEach((clip) => clip.launch()));
  }

  /** The tracked state of one clip: it follows the launcher's cells. */
  state(track: number, slot: number): ClipState {
    const t = this.tracks[track]!;
    const clip = this.clip(track, slot);
    const waiting = t.queued.value;
    if (waiting && waiting.clip === clip) return "queued";
    if (t.playing.value === clip) return waiting && waiting.clip === null ? "stopping" : "playing";
    return "idle";
  }

  /** How many tracks sound now (tracked). */
  get playingCount(): number {
    return this.launcher.playing.value.length;
  }

  /** The waiting changes, soonest first (tracked). */
  get waiting() {
    return this.launcher.queued.value;
  }

  /** Where a playing clip is in its bar, 0..1 (read it each frame: it is not tracked); null when it is not playing. */
  progress(track: number, slot: number): number | null {
    const position = this.clip(track, slot).position;
    return position === null ? null : (position % BEATS_PER_BAR) / BEATS_PER_BAR;
  }

  /** Bar and beat under the transport, 1-based; null while it is stopped. Read it each frame. */
  position(): { bar: number; beat: number } | null {
    if (!this.running) return null;
    const beats = Math.max(0, this.clock.beat);
    return { bar: Math.floor(beats / BEATS_PER_BAR) + 1, beat: Math.floor(beats % BEATS_PER_BAR) + 1 };
  }

  label(key: TrackKey): string {
    return key[0]!.toUpperCase() + key.slice(1);
  }

  dispose(): void {
    this.launcher.dispose();
    this.clock.dispose();
    this.master.disconnect();
  }
}
