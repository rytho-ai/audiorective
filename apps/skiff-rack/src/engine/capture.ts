import { encodeWavData, encodeWavHeader } from "@audiorective/core";
import { AudioRecorder, type RecordedAudio, type RecordedAudioSpan } from "@audiorective/recorder";
import { OutModule } from "./modules";
import type { RackEngine } from "./rack-engine";

/**
 * Takes what the rack plays, sample for sample, from the OUT module's master gain (before the speakers):
 * the package recorder (`@audiorective/recorder`) fed by `out.connect(recorder)`. P6's Record button reuses it;
 * P2 uses it to measure live edits (see window.rack.capture).
 */
export class OutputCapture {
  private recorder: AudioRecorder | null = null;
  private out: OutModule | null = null;
  private pending: Promise<RecordedAudio> | null = null;

  constructor(private readonly engine: RackEngine) {}

  get recording() {
    return this.recorder !== null;
  }

  /** start capturing; resolves once frames are being captured, with the audio-clock time it began */
  async start(): Promise<void> {
    if (this.recorder) throw new Error("already recording");
    const out = [...this.engine.modules.values()].find((m): m is OutModule => m instanceof OutModule);
    if (!out) throw new Error("there is no OUT module to record");
    this.out = out;
    this.recorder = new AudioRecorder(this.engine.ctx, { channels: 2 });
    out.connect(this.recorder);
    this.pending = this.recorder.record();
    const rec = this.recorder;
    let failed = false;
    try {
      // `cells.state` leaves "armed" when the worklet has begun capturing
      await Promise.race([
        this.pending,
        new Promise<void>((resolve) => {
          const tick = () => (failed || rec.cells.state.value === "recording" ? resolve() : setTimeout(tick, 10));
          tick();
        }),
      ]);
    } catch (e) {
      failed = true;
      this.release(rec);
      throw e;
    }
    this.pending.catch(() => {});
  }

  async stop(): Promise<RecordedAudio> {
    const rec = this.recorder;
    if (!rec) throw new Error("not recording");
    const take = await rec.stop();
    this.release(rec);
    return take;
  }

  private release(rec: AudioRecorder): void {
    this.out?.disconnect(rec);
    rec.dispose();
    this.recorder = null;
    this.out = null;
  }
}

const WAV_FORMAT = { channelCount: 2, bitDepth: 24 } as const;
const MAX_WAV_FRAMES = Math.floor((0xffffffff - 36) / (WAV_FORMAT.channelCount * (WAV_FORMAT.bitDepth / 8)));

/** what the Record button leaves behind */
export interface WavTake {
  blob: Blob;
  frames: number;
  seconds: number;
  sampleRate: number;
  span: RecordedAudioSpan;
  /** skipped render intervals the recorder reported (frames), empty for a healthy take */
  dropouts: number;
}

/**
 * The toolbar's Record: the OUT module's output (after the limiter, what is heard) streamed into a 24-bit stereo WAV in pieces,
 * the recipe of core.md "A long recording, written in pieces": each chunk of the package `AudioRecorder` becomes a Blob as it arrives,
 * and the 44-byte header goes in front at the end. Nothing holds float PCM, so a long take costs no heap.
 * A WAV holds under 4 GiB: `onFull` is called one second before that (about 4 h at 48 kHz), and frames past the limit are left out.
 */
export class WavRecording {
  private recorder: AudioRecorder | null = null;
  private out: OutModule | null = null;
  private parts: Blob[] = [];
  private _frames = 0;
  private pending: Promise<RecordedAudioSpan> | null = null;
  private readonly listeners = new Set<() => void>();
  /** the last finished take (kept in memory for the page to inspect; the file itself was downloaded) */
  last: WavTake | null = null;
  /** an error from the writer or the recorder, as text */
  error: string | null = null;

  /** called once per take when the file is nearly full; the owner stops the take */
  onFull: (() => void) | null = null;

  constructor(
    private readonly engine: RackEngine,
    private readonly maxFrames = MAX_WAV_FRAMES,
  ) {}

  get recording() {
    return this.recorder !== null;
  }
  /** frames written so far (the elapsed time on the audio clock is this over the sample rate) */
  get frames() {
    return this._frames;
  }
  get seconds() {
    return this._frames / this.engine.ctx.sampleRate;
  }
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    for (const l of this.listeners) l();
  }

  async start(): Promise<void> {
    if (this.recorder) throw new Error("already recording");
    const out = [...this.engine.modules.values()].find((m): m is OutModule => m instanceof OutModule);
    if (!out) throw new Error("there is no OUT module to record");
    await this.engine.resume();
    this.error = null;
    this.parts = [];
    this._frames = 0;
    const rec = new AudioRecorder(this.engine.ctx, { channels: 2 });
    const format = { ...WAV_FORMAT, sampleRate: this.engine.ctx.sampleRate };
    let full = false;
    this.recorder = rec;
    this.out = out;
    out.connect(rec);
    this.pending = rec.record({
      onChunk: (chunk) => {
        const frames = Math.min(chunk.channels[0]!.length, this.maxFrames - this._frames);
        if (frames > 0) {
          const channels = chunk.channels.map((channel) => channel.subarray(0, frames));
          this.parts.push(new Blob([encodeWavData({ sampleRate: format.sampleRate, channels }, format)]));
          this._frames += frames;
        }
        if (!full && this._frames >= this.maxFrames - format.sampleRate) {
          full = true;
          this.onFull?.();
        }
      },
    });
    this.pending.catch((e) => {
      if (!(e instanceof DOMException && e.name === "AbortError")) this.error = e instanceof Error ? e.message : String(e);
    });
    await new Promise<void>((resolve) => {
      const tick = () => (rec.cells.state.value === "recording" || this.error ? resolve() : setTimeout(tick, 10));
      tick();
    });
    this.changed();
  }

  async stop(): Promise<WavTake> {
    const rec = this.recorder;
    if (!rec) throw new Error("not recording");
    const sampleRate = this.engine.ctx.sampleRate;
    try {
      const span = await rec.stop({ result: "span" });
      const frames = this._frames;
      const blob = new Blob([encodeWavHeader({ ...WAV_FORMAT, sampleRate }, frames), ...this.parts], { type: "audio/wav" });
      const dropouts = (span.dropouts ?? []).reduce((n, d) => n + (d.endFrame - d.startFrame), 0);
      this.last = { blob, frames, seconds: frames / sampleRate, sampleRate, span, dropouts };
      return this.last;
    } finally {
      this.out?.disconnect(rec);
      rec.dispose();
      this.recorder = null;
      this.out = null;
      this.pending = null;
      this.parts = [];
      this.changed();
    }
  }
}

/** download a Blob under a file name (an anchor click) */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
