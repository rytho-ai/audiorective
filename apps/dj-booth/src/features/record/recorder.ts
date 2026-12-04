// features/record/recorder.ts: record the mix (what the audience hears: the master after the limiter) to a 16-bit WAV file.
// `AudioRecorder` from @audiorective/recorder streams chunks (`onChunk`), so a long set never sits in memory as float PCM: core's
// `encodeWavData` turns each chunk into 16-bit samples, and every ~4 MB of them is sealed into a Blob the browser may keep on disk.
// Stop puts `encodeWavHeader` in front and offers the file (docs/core.md "A long recording, written in pieces"). A WAV holds under
// 4 GiB, so a take stops itself a second before that (about 6 h of 48 kHz stereo).
import { cell, encodeWavData, encodeWavHeader } from "@audiorective/core";
import { AudioRecorder, type RecordedAudioChunk } from "@audiorective/recorder";
import type { App } from "../../core/app";
import { t } from "../../core/i18n";

const CHANNELS = 2;
const BIT_DEPTH = 16;
const BLOCK = CHANNELS * (BIT_DEPTH / 8);
/** the most frames a WAV of this format holds (encodeWavHeader throws past it) */
const MAX_FRAMES = Math.floor((0xffffffff - 36) / BLOCK);
const SEAL_BYTES = 4 * 1024 * 1024;

export interface Take {
  url: string;
  name: string;
  seconds: number;
  bytes: number;
}

/** The finished file of the last take (null before the first one) and the running state of the current one. */
export class MixRecorder {
  readonly recording = cell(false);
  /** captured seconds of the running take, updated with every chunk */
  readonly seconds = cell(0);
  readonly last = cell<Take | null>(null);
  private recorder: AudioRecorder | null = null;
  private sealed: Blob[] = [];
  private pending: ArrayBuffer[] = [];
  private pendingBytes = 0;
  private frames = 0;
  private sampleRate = 48000;
  private startedAt = new Date();
  private stopping = false;

  constructor(private readonly app: App) {}

  toggle() {
    if (this.recording.value) void this.stop();
    else void this.start();
  }

  async start() {
    if (this.recording.value) return;
    const ctx = this.app.ctx;
    if (ctx.state !== "running") await ctx.resume().catch(() => {});
    if (!this.recorder) {
      this.recorder = new AudioRecorder(ctx, { channels: CHANNELS });
      // the tap is after the limiter and before the output device switch: the mix as the room hears it, whatever the phones mode
      this.app.engine.limiter.output.connect(this.recorder.input);
    }
    this.sealed = [];
    this.pending = [];
    this.pendingBytes = 0;
    this.frames = 0;
    this.sampleRate = ctx.sampleRate;
    this.startedAt = new Date();
    this.seconds.value = 0;
    this.recording.value = true;
    const take = this.recorder.record({ onChunk: (c) => this.write(c) });
    take.then(
      () => this.finish(),
      (err: unknown) => {
        // a Stop before the first captured frame is a normal cancel; anything else is said in the notice
        const abort = err instanceof DOMException && err.name === "AbortError";
        this.recording.value = false;
        this.stopping = false;
        if (!abort) this.app.notifyText(t("rec.failed", { reason: (err as Error).message }));
      },
    );
  }

  async stop() {
    if (!this.recording.value || !this.recorder || this.stopping) return;
    this.stopping = true;
    await this.recorder.stop({ result: "span" }).catch(() => {}); // the take's own promise reports success or failure
  }

  private write(chunk: RecordedAudioChunk) {
    const [l, r = l] = chunk.channels as Float32Array[];
    // a mono capture is written as two equal channels, so every take is a stereo file
    const bytes = encodeWavData({ sampleRate: this.sampleRate, channels: [l!, r!] }, { bitDepth: BIT_DEPTH });
    this.pending.push(bytes.buffer);
    this.pendingBytes += bytes.byteLength;
    this.frames += l!.length;
    if (this.pendingBytes >= SEAL_BYTES) this.seal();
    this.seconds.value = this.frames / this.sampleRate;
    if (this.frames >= MAX_FRAMES - this.sampleRate && !this.stopping) {
      this.app.notify("rec.limit", {}, "info");
      void this.stop();
    }
  }

  private seal() {
    if (!this.pending.length) return;
    this.sealed.push(new Blob(this.pending));
    this.pending = [];
    this.pendingBytes = 0;
  }

  private finish() {
    this.seal();
    const header = encodeWavHeader({ sampleRate: this.sampleRate, channelCount: CHANNELS, bitDepth: BIT_DEPTH }, this.frames);
    const blob = new Blob([header, ...this.sealed], { type: "audio/wav" });
    this.sealed = [];
    const old = this.last.value;
    if (old) URL.revokeObjectURL(old.url);
    const d = this.startedAt;
    const pad = (n: number) => String(n).padStart(2, "0");
    const name = `dj-booth-mix-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.wav`;
    this.last.value = { url: URL.createObjectURL(blob), name, seconds: this.seconds.value, bytes: blob.size };
    this.recording.value = false;
    this.stopping = false;
  }
}
