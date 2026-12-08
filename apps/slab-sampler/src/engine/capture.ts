import { cell } from "@audiorective/core";
import { AudioRecorder, type RecordedAudio } from "@audiorective/recorder";
import type { Slab } from "./engine";
import type { PatternPlayer } from "./patterns";

export const RING_SECONDS = 40;
/** below this peak (about -60 dBFS) a take counts as silent and is not saved over a pad */
export const SILENT = 0.001;

const barSeconds = (bpm: number) => (4 * 60) / bpm;

/** A take (planar PCM) as an AudioBuffer (the recorder recipe). */
export function takeToBuffer(channels: readonly Float32Array[], sampleRate: number): AudioBuffer {
  const b = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0]!.length, sampleRate });
  channels.forEach((c, i) => b.copyToChannel(new Float32Array(c), i));
  return b;
}
export function peakOf(channels: readonly Float32Array[]): number {
  let p = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]!));
  return p;
}

/**
 * Skip-back: the master is always recorded by one streaming `AudioRecorder` (`record({ onChunk })`, no length) into a ring of the last
 * 40 s that the app owns (the library has no rolling buffer). Frames keep the recorder's absolute positions, so a stretch is asked for by frame range.
 */
export class SkipBack {
  readonly sr: number;
  readonly cap: number;
  readonly ring: Float32Array[];
  readonly recorder: AudioRecorder;
  /** the window the screen shows, 25 or 40 seconds */
  readonly window = cell<25 | 40>(25);
  /** how far back the mark is, seconds */
  readonly back = cell(0);
  readonly rev = cell(0);
  /** absolute frame after the newest captured frame; 0 before the first chunk */
  head = 0;
  /** absolute frame of the first captured frame; -1 before the first chunk */
  first = -1;
  chunks = 0;
  restarts = 0;
  lastError: unknown = null;
  private running = false;

  constructor(
    private readonly gb: Slab,
    private readonly player: PatternPlayer,
  ) {
    const ctx = gb.core.context;
    this.sr = ctx.sampleRate;
    this.cap = Math.round(RING_SECONDS * this.sr);
    this.ring = [new Float32Array(this.cap), new Float32Array(this.cap)];
    this.recorder = new AudioRecorder(ctx, { channels: 2 });
    gb.limiter.connect(this.recorder); // the final output, after the buses and the limiter
    gb.core.state.subscribe((s) => s === "running" && this.start());
    if (gb.core.state.value === "running") this.start();
  }

  private start() {
    if (this.running) return;
    this.running = true;
    this.recorder
      .record({ onChunk: (c) => this.write(c.startFrame, c.channels) })
      .then(
        () => undefined,
        (e) => {
          this.lastError = e;
        },
      )
      .finally(() => {
        this.running = false;
        this.restarts++;
        setTimeout(() => this.gb.core.state.value === "running" && this.start(), 500);
      });
  }

  private write(startFrame: number, ch: readonly Float32Array[]) {
    const n = ch[0]!.length;
    if (this.first < 0) this.first = startFrame;
    // a gap between chunks (a skipped render interval) is silence, not stale ring content
    if (this.head && startFrame > this.head) {
      for (let f = this.head; f < Math.min(startFrame, this.head + this.cap); f++) for (const r of this.ring) r[f % this.cap] = 0;
    }
    const at = startFrame % this.cap;
    for (let c = 0; c < 2; c++) {
      const src = ch[Math.min(c, ch.length - 1)]!;
      const r = this.ring[c]!;
      const first = Math.min(n, this.cap - at);
      r.set(src.subarray(0, first), at);
      if (first < n) r.set(src.subarray(first), 0);
    }
    this.head = startFrame + n;
    this.chunks++;
  }

  /** frames held now (at most the ring) */
  get held() {
    return this.first < 0 ? 0 : Math.min(this.cap, this.head - this.first);
  }
  /** seconds of history available, capped at the shown window */
  get seconds() {
    return Math.min(this.window.value, this.held / this.sr);
  }
  barFrames(bpm = this.player.tempo.value) {
    return Math.round(barSeconds(bpm) * this.sr);
  }
  /** the frame the next save would end on: the last bar line already captured while the transport plays, else the newest frame */
  endFrame(): number {
    if (this.player.playing) {
      const tl = this.player.clock.timeline;
      const beat = tl.timeToBeat(this.head / this.sr);
      const line = Math.floor(beat / 4) * 4;
      if (line > 0) {
        const f = Math.round(tl.beatToTime(line) * this.sr);
        if (f <= this.head && f - this.barFrames() >= Math.max(this.first, this.head - this.cap)) return f;
      }
    }
    return this.head;
  }
  /** whole bars the mark selects (at least one, at most what the ring holds) */
  bars(end = this.endFrame()): number {
    const bar = this.barFrames();
    const avail = Math.floor((end - Math.max(this.first, this.head - this.cap)) / bar);
    const want = Math.round((this.back.value * this.sr) / bar);
    return Math.max(1, Math.min(avail, want));
  }
  /** copy of frames [from, to) (absolute) */
  extract(from: number, to: number): Float32Array[] {
    if (to > this.head || from < Math.max(this.first, this.head - this.cap) || to <= from) throw new RangeError("skip-back range is not held");
    return this.ring.map((r) => {
      const out = new Float32Array(to - from);
      for (let i = 0; i < out.length; ) {
        const at = (from + i) % this.cap;
        const n = Math.min(out.length - i, this.cap - at);
        out.set(r.subarray(at, at + n), i);
        i += n;
      }
      return out;
    });
  }
  /** the take a save would make now: from the mark to now, snapped to whole bars */
  take(): { channels: Float32Array[]; bars: number; start: number; end: number } {
    const end = this.endFrame();
    const bars = this.bars(end);
    const start = end - bars * this.barFrames();
    return { channels: this.extract(start, end), bars, start, end };
  }
  /** 128 peaks (0..1) of the shown window, oldest left; a window not yet filled shows its silent part on the left */
  peaks(): number[] {
    const win = Math.round(this.window.value * this.sr);
    const out = new Array<number>(128).fill(0);
    const lo = Math.max(this.first, this.head - this.cap, this.head - win);
    if (this.first < 0) return out;
    const per = win / 128;
    for (let x = 0; x < 128; x++) {
      const a = Math.max(lo, Math.round(this.head - win + x * per));
      const b = Math.round(this.head - win + (x + 1) * per);
      let p = 0;
      const step = Math.max(1, Math.floor((b - a) / 64));
      for (let f = a; f < b; f += step) {
        const i = f % this.cap;
        p = Math.max(p, Math.abs(this.ring[0]![i]!), Math.abs(this.ring[1]![i]!));
      }
      out[x] = Math.min(1, p);
    }
    return out;
  }
  /** peak of the newest ~40 ms per channel, for the rec screen's meter */
  level(): [number, number] {
    const n = Math.min(this.held, Math.round(this.sr * 0.04));
    const l: [number, number] = [0, 0];
    for (let c = 0; c < 2; c++) for (let f = this.head - n; f < this.head; f++) l[c] = Math.max(l[c]!, Math.abs(this.ring[c]![f % this.cap]!));
    return l;
  }
}

export type ResampleState = "idle" | "armed" | "recording" | "done";

/** Resample: a second `AudioRecorder` on the master, attached to the clock so a take starts on the bar and lasts a whole number of bars. */
export class Resampler {
  readonly recorder: AudioRecorder;
  readonly bars = cell<1 | 2 | 4>(2);
  readonly state = cell<ResampleState>("idle");
  /** the pad the take lands on, set when armed */
  target: string | null = null;
  seconds = 0;
  last: RecordedAudio | null = null;
  private detach: () => void;

  constructor(
    private readonly gb: Slab,
    private readonly player: PatternPlayer,
  ) {
    this.recorder = new AudioRecorder(gb.core.context, { channels: 2 });
    gb.limiter.connect(this.recorder);
    this.detach = player.clock.attach(this.recorder);
  }

  /** progress 0..1 of the take being recorded */
  progress(): number {
    const st = this.recorder.cells.startedAt.value;
    if (this.state.value !== "recording" || st === null || !this.seconds) return 0;
    return Math.min(1, Math.max(0, (this.gb.core.context.currentTime - st) / this.seconds));
  }

  /**
   * Arm: with the transport playing, the take starts on the next bar line; with it stopped it starts at once (the recorder's bar quantize
   * needs a playing clock). Resolves with the take, or null when cancelled.
   */
  async arm(pad: string): Promise<RecordedAudio | null> {
    if (this.state.value === "armed" || this.state.value === "recording") return null;
    const bars = this.bars.value;
    this.target = pad;
    this.seconds = bars * barSeconds(this.player.tempo.value);
    this.state.value = "armed";
    const stop = this.recorder.cells.state.subscribe((s) => {
      if (s === "recording") this.state.value = "recording";
    });
    try {
      const take = await (this.player.playing
        ? this.recorder.record({ quantize: "1m", length: `${bars}m` })
        : this.recorder.record({ length: this.seconds }));
      this.last = take;
      this.state.value = "done";
      return take;
    } catch (e) {
      this.state.value = "idle";
      if (e instanceof DOMException && e.name === "AbortError") return null;
      throw e;
    } finally {
      stop();
    }
  }
  cancel() {
    if (this.state.value === "armed" || this.state.value === "recording") this.recorder.cancel();
  }
  dispose() {
    this.detach();
    this.recorder.dispose();
  }
}
