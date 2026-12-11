// App glue (P1): shell events <-> audio. Input selection, the input meter, detection display, mic failures, the latency readout.
import { effect } from "@audiorective/core";
import type { MicrophoneInput } from "@audiorective/recorder";
import type { MessageKind, Scale, Shell, Source } from "../shell/types";
import { LiveTuneAudio, type MicReport } from "./audio";
import { hzToMidi, median, nearestScaleNote, percentile } from "./pitch-math";

/** One detection reading with the audio-clock time it reached the page. */
export interface DetectedFrame {
  /** ctx.currentTime when the reading arrived on the page. */
  t: number;
  voiced: boolean;
  hz: number | null;
  clarity: number;
}

export interface AppSettings {
  key: number;
  scale: Scale;
  speedMs: number;
  mix: number;
  bypass: boolean;
}

const dbToLevel = (peak: number): number => {
  const db = 20 * Math.log10(Math.max(peak, 1e-6));
  return Math.min(1, Math.max(0, (db + 60) / 60)); // -60 dBFS .. 0 dBFS -> 0..1
};

function micFailure(e: unknown): { kind: MessageKind; text: string } {
  const name = e instanceof DOMException ? e.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return { kind: "denied", text: "麥克風權限被拒絕了。請在瀏覽器網址列允許使用麥克風後再按一次，或先改用「測試人聲」或「人聲錄音」。" };
    case "NotFoundError":
    case "OverconstrainedError":
      return { kind: "no-device", text: "找不到麥克風。請接上麥克風後再試，或先改用「測試人聲」或「人聲錄音」。" };
    case "NotReadableError":
      return { kind: "error", text: "麥克風被別的程式佔用，無法開啟。請關掉佔用它的程式，或先改用其他輸入。" };
    default:
      return { kind: "error", text: `無法開啟麥克風（${name || (e instanceof Error ? e.message : String(e))}）。其他輸入仍可使用。` };
  }
}

export class LiveTuneApp {
  settings: AppSettings = { key: 0, scale: "major", speedMs: 25, mix: 1, bypass: false };
  /** Every distinct detector reading, for checks (bounded). */
  readonly frames: DetectedFrame[] = [];
  /** |cents off the nearest scale note| of the dry input, last voiced frames. */
  private readonly rawErrors: number[] = [];
  private audio: LiveTuneAudio | null = null;
  private starting: Promise<LiveTuneAudio> | null = null;
  private current: Source | null = null;
  private micLine = "";
  private latencyReads: number[] = [];
  private readonly stops: Array<() => void> = [];
  private chain: Promise<void> = Promise.resolve();
  private token = 0;

  constructor(
    private readonly shell: Shell,
    private readonly voxUrl: string,
  ) {
    const s = shell.getState();
    this.settings = { key: s.key, scale: s.scale, speedMs: s.speedMs, mix: s.mix, bypass: s.bypass };
    this.stops.push(
      shell.on("source", (src) => this.enqueue(() => this.select(src))),
      shell.on("stop", () => this.enqueue(() => this.stop())),
      shell.on("key", (k) => (this.settings.key = k)),
      shell.on("scale", (sc) => (this.settings.scale = sc)),
      shell.on("speed", (ms) => (this.settings.speedMs = ms)),
      shell.on("mix", (v) => (this.settings.mix = v)),
      shell.on("bypass", (b) => (this.settings.bypass = b)),
    );
  }

  get engine(): LiveTuneAudio | null {
    return this.audio;
  }

  /** Window handle for in-page checks. */
  get currentSource(): Source | null {
    return this.current;
  }

  private enqueue(job: () => Promise<void>): void {
    this.chain = this.chain.then(job).catch((e) => {
      console.error("live-tune job failed", e);
      this.shell.showMessage("error", `發生錯誤：${e instanceof Error ? e.message : String(e)}`);
    });
  }

  private async ensureAudio(): Promise<LiveTuneAudio> {
    if (this.audio) return this.audio;
    this.starting ??= LiveTuneAudio.create({ voxUrl: this.voxUrl }).then((a) => {
      this.audio = a;
      this.startLoops(a);
      return a;
    });
    return this.starting;
  }

  private async select(src: Source): Promise<void> {
    const myToken = ++this.token;
    this.shell.clearMessage();
    const audio = await this.ensureAudio();
    await audio.resume();
    if (src === "mic") {
      if (this.current === "mic" && audio.mic?.cells.state.value === "live") return; // already live
      let mic: MicrophoneInput;
      try {
        mic = await audio.openMic();
      } catch (e) {
        const f = micFailure(e);
        this.shell.showMessage(f.kind, f.text);
        this.shell.setSource(this.current); // the other inputs keep working: the previous source stays
        return;
      }
      if (myToken !== this.token) {
        mic.dispose();
        return;
      }
      const previousMic = audio.mic;
      audio.useMic(mic);
      if (previousMic) audio.releaseMic(previousMic);
      this.watchMic(audio, mic);
      this.micLine = this.describeMic(audio.micReport(mic));
    } else {
      const wasMic = audio.mic;
      if (src === "test") audio.useTest();
      else await audio.useVox();
      if (wasMic) audio.releaseMic(wasMic);
      this.micLine = "";
    }
    this.current = src;
    this.shell.setSource(src);
    if (!this.shell.getState().running) this.shell.setRunning(true);
    this.shell.clearPitch();
    this.frames.length = 0;
    this.rawErrors.length = 0;
    this.latencyReads = [];
    this.updateFootnote();
  }

  private async stop(): Promise<void> {
    this.token++;
    const audio = this.audio;
    if (audio) {
      const mic = audio.mic;
      audio.stopInput();
      if (mic) audio.releaseMic(mic);
    }
    this.current = null;
    this.micLine = "";
    this.shell.setSource(null);
    this.shell.setRunning(false);
    this.shell.setFootnote(null);
    this.shell.setInputLevel(0);
  }

  /** An unplugged or lost device ends the track; say so and leave the other inputs usable. */
  private watchMic(audio: LiveTuneAudio, mic: MicrophoneInput): void {
    const stop = effect(() => {
      if (mic.cells.state.value !== "ended") return;
      queueMicrotask(() => {
        if (audio.mic !== mic) return; // we released it ourselves
        this.enqueue(async () => {
          if (audio.mic !== mic) return;
          audio.stopInput();
          audio.releaseMic(mic);
          this.current = null;
          this.micLine = "";
          this.shell.setSource(null);
          this.shell.setRunning(false);
          this.shell.setFootnote(null);
          this.shell.setInputLevel(0);
          this.shell.showMessage("unplugged", "麥克風已中斷（可能被拔掉了）。請重新接上後再按「麥克風」，或改用「測試人聲」或「人聲錄音」。");
        });
      });
    });
    this.stops.push(stop);
  }

  private describeMic(r: MicReport): string {
    const onoff = (v: boolean | undefined) => (v === false ? "關" : v === true ? "開" : "不明");
    const off3 = r.echoCancellation === false && r.noiseSuppression === false && r.autoGainControl === false;
    return (
      `麥克風「${r.label || "?"}」：回音消除 ${onoff(r.echoCancellation)} · 降噪 ${onoff(r.noiseSuppression)} · 自動增益 ${onoff(r.autoGainControl)}` +
      ` · ${r.sampleRate ?? "?"} Hz · ${r.channelCount ?? "?"} ch${off3 ? "" : "（警告：瀏覽器沒有關閉語音處理）"}`
    );
  }

  private updateFootnote(): void {
    this.shell.setFootnote(this.micLine || null);
  }

  /** The three parts of the latency readout; processing is P2's. */
  private latencyParts(audio: LiveTuneAudio) {
    let inputMs: number | null = 0; // test voice and vox.mp3 are generated in the page: no capture device, no input latency
    let inputNote = "測試人聲與人聲錄音是在頁面內產生的，沒有輸入裝置延遲";
    if (this.current === "mic" && audio.mic) {
      const r = audio.micReport();
      inputMs = r.latency !== undefined ? r.latency * 1000 : null;
      inputNote =
        r.latency !== undefined
          ? `麥克風 track 回報輸入延遲 ${(r.latency * 1000).toFixed(1)} ms`
          : "瀏覽器沒有回報麥克風輸入延遲（track settings 沒有 latency）";
    }
    const ctx = audio.ctx;
    const base = ctx.baseLatency ?? 0;
    const outLat = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0;
    const outputMs = outLat > 0 ? (base + outLat) * 1000 : null;
    const heardMs = (ctx.currentTime - audio.engine.time.heard) * 1000;
    this.latencyReads.push(heardMs);
    if (this.latencyReads.length > 120) this.latencyReads.shift();
    const heardMedian = median(this.latencyReads);
    const outputNote =
      `輸出：baseLatency ${(base * 1000).toFixed(1)} ms + outputLatency ${outLat > 0 ? (outLat * 1000).toFixed(1) + " ms" : "未回報"}` +
      (heardMedian !== null
        ? `；時間對照（currentTime − heard）中位數 ${heardMedian.toFixed(1)} ms，含 graph 延遲 ${((audio.engine.latency.value / ctx.sampleRate) * 1000).toFixed(1)} ms`
        : "");
    return { inputMs, outputMs, detail: `${inputNote}。${outputNote}。處理延遲（偵測＋移調）尚未接上。` };
  }

  // ---- per-frame loops --------------------------------------------------------------------------------

  private startLoops(audio: LiveTuneAudio): void {
    const meter = audio.engine.meter(audio.bus);
    // Record every distinct reading with the audio-clock time it reached the page (for the checks).
    this.stops.push(
      effect(() => {
        const r = audio.tuner.cells.reading.value;
        this.frames.push({ t: audio.ctx.currentTime, voiced: r.voiced, hz: r.hz, clarity: r.clarity });
        if (this.frames.length > 20000) this.frames.splice(0, 5000);
      }),
    );
    let lastNumbers = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (this.current === null) return;
      // input meter
      const lv = meter.value[0];
      this.shell.setInputLevel(lv ? dbToLevel(lv.hold) : 0);
      // detection display: read the latest reading every frame (the cell only changes when a field does)
      const r = audio.tuner.cells.reading.value;
      const t = audio.ctx.currentTime;
      if (r.voiced) {
        const detectedMidi = hzToMidi(r.hz);
        const target = nearestScaleNote(detectedMidi, this.settings.key, this.settings.scale);
        const cents = (detectedMidi - target) * 100;
        this.shell.pushPitch({ time: t, detectedMidi, targetMidi: target });
        this.shell.setNote({ detectedMidi, cents, targetMidi: target });
        this.shell.setNeedles({ raw: cents, corrected: null });
        this.rawErrors.push(Math.abs(cents));
        if (this.rawErrors.length > 600) this.rawErrors.shift();
      } else {
        this.shell.pushPitch({ time: t, detectedMidi: null, targetMidi: null });
        this.shell.setNote(null);
        this.shell.setNeedles({ raw: null, corrected: null });
      }
      const now = performance.now();
      if (now - lastNumbers > 250) {
        lastNumbers = now;
        const lat = this.latencyParts(audio);
        const total = lat.inputMs !== null && lat.outputMs !== null ? lat.inputMs + lat.outputMs : null;
        this.shell.setNumbers({
          before: { median: median(this.rawErrors), p90: percentile(this.rawErrors, 0.9) },
          latency: {
            totalMs: total,
            parts: [
              { label: "輸入", ms: lat.inputMs },
              { label: "處理", ms: null },
              { label: "輸出", ms: lat.outputMs },
            ],
            detail: lat.detail,
          },
        });
      }
    };
    let raf = requestAnimationFrame(tick);
    this.stops.push(
      () => cancelAnimationFrame(raf),
      () => meter.dispose(),
    );
  }

  destroy(): void {
    for (const s of this.stops.splice(0)) s();
    this.audio?.dispose();
  }
}
