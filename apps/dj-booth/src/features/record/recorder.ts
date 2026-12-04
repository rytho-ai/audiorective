// features/record/recorder.ts: record the mix (what the audience hears: the master after the limiter) to a 16-bit WAV file.
// `AudioRecorder` from @audiorective/recorder streams chunks (`onChunk`), so a long set never sits in memory as float PCM: each chunk
// becomes interleaved 16-bit samples, and every ~4 MB of them is sealed into a Blob the browser may keep on disk. Stop writes the
// 44-byte header in front and offers the file. A WAV header counts bytes in 32 bits, so a take stops itself before 4 GB (about 6 h).
import { cell } from "@audiorective/core";
import { AudioRecorder, type RecordedAudioChunk } from "@audiorective/recorder";
import type { App } from "../../core/app";
import { t } from "../../core/i18n";

const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const MAX_DATA_BYTES = 0xffffffff - 44 - 1024 * 1024; // keep clear of the 32-bit RIFF size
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
  private dataBytes = 0;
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
    this.dataBytes = 0;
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
    const n = l!.length;
    const out = new Int16Array(n * CHANNELS);
    for (let i = 0; i < n; i++) {
      out[2 * i] = toInt16(l![i]!);
      out[2 * i + 1] = toInt16(r![i]!);
    }
    this.pending.push(out.buffer);
    this.pendingBytes += out.byteLength;
    this.dataBytes += out.byteLength;
    if (this.pendingBytes >= SEAL_BYTES) this.seal();
    this.seconds.value = this.dataBytes / (CHANNELS * BYTES_PER_SAMPLE * this.sampleRate);
    if (this.dataBytes >= MAX_DATA_BYTES && !this.stopping) {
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
    const blob = new Blob([wavHeader(this.dataBytes, this.sampleRate, CHANNELS), ...this.sealed], { type: "audio/wav" });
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

const toInt16 = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * 32767)));

/** the canonical 44-byte PCM WAV header for `dataBytes` of 16-bit interleaved samples */
function wavHeader(dataBytes: number, sampleRate: number, channels: number): ArrayBuffer {
  const b = new DataView(new ArrayBuffer(44));
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  const blockAlign = channels * BYTES_PER_SAMPLE;
  ascii(0, "RIFF");
  b.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); // PCM
  b.setUint16(22, channels, true);
  b.setUint32(24, Math.round(sampleRate), true);
  b.setUint32(28, Math.round(sampleRate) * blockAlign, true);
  b.setUint16(32, blockAlign, true);
  b.setUint16(34, 16, true);
  ascii(36, "data");
  b.setUint32(40, dataBytes, true);
  return b.buffer;
}
