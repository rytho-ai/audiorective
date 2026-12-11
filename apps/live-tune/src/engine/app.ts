// App glue (P1): shell events <-> audio. Input selection, the input meter, detection display, mic failures, the latency readout.
import { effect } from "@audiorective/core";
import type { MicrophoneInput } from "@audiorective/recorder";
import type { MessageKind, Scale, Shell, Source } from "../shell/types";
import { DEFAULT_SHIFTER, LiveTuneAudio, type MicReport, type ShifterOptions } from "./audio";
import { ShiftGlide } from "./corrector";
import { measureDetectionLag, measureShifterImpulse, type ImpulseResult } from "./latency";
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

/** What a source switch came to: the same message the shell shows the person when it fails. */
export type SourceResult = { ok: true } | { ok: false; kind: MessageKind; text: string };

/** One part of the latency readout: its value and where the value comes from. */
export interface LatencyPart {
  ms: number | null;
  label: "measured" | "reported" | "not-applicable" | "unknown";
  basis: string;
}

export interface LatencyReport {
  input: LatencyPart;
  /** What the pitch shifter delays every sample (0 in bypass). */
  shifter: LatencyPart;
  /** Time from a new note starting to the detector reading it; delays when the correction starts, not the sound. */
  detection: LatencyPart;
  output: LatencyPart;
  /** input + shifter + output: how late the singer hears their own voice. null while a part is unknown. */
  audioPathMs: number | null;
  /** The shell's total: audioPathMs + detection. */
  shellTotalMs: number | null;
  source: Source | null;
  bypass: boolean;
  blockMs: number | null;
  sampleRate: number;
}

export class LiveTuneApp {
  settings: AppSettings = { key: 0, scale: "major", speedMs: 25, mix: 1, bypass: false };
  /** Every distinct detector reading, for checks (bounded). */
  readonly frames: DetectedFrame[] = [];
  /** |cents off the nearest scale note| of the dry input, last voiced frames. */
  private readonly rawErrors: number[] = [];
  /** The same for the pitch detected on the output. */
  private readonly outErrors: number[] = [];
  private readonly glide = new ShiftGlide();
  private lastControl = 0;
  private lastWritten = 0;
  /** What the control loop last decided (for the display and the checks). */
  applied = { shift: 0, target: null as number | null, midi: null as number | null };
  /** Impulse measurement of the active shifter, and the silent note-onset measurement of the detector. */
  shifterImpulse: ImpulseResult | null = null;
  detectLagMs: number | null = null;
  private calibrating = false;
  /** Per-poll largest sample-to-sample jump of the dry input and of the output, ~5 s of polls. */
  private readonly jumpIn: number[] = [];
  private readonly jumpOut: number[] = [];
  private lastPoll = 0;
  missedPolls = 0;
  /** Test hook: hold the shift at this many semitones instead of correcting (null = correct). */
  frozenShift: number | null = null;
  clickRatio: number | null = null;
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
      shell.on("mix", (v) => {
        this.settings.mix = v;
        this.applyMix();
      }),
      shell.on("bypass", (b) => {
        this.settings.bypass = b;
        this.audio?.setBypass(b);
      }),
    );
  }

  /** Test hook: set several controls at once through the same state the shell events use, and show them on the shell. */
  set(v: Partial<AppSettings>): void {
    Object.assign(this.settings, v);
    if (v.key !== undefined) this.shell.setKey(v.key);
    if (v.scale !== undefined) this.shell.setScale(v.scale);
    if (v.speedMs !== undefined) this.shell.setSpeed(v.speedMs);
    if (v.mix !== undefined) {
      this.shell.setMix(v.mix);
      this.applyMix();
    }
    if (v.bypass !== undefined) {
      this.shell.setBypass(v.bypass);
      this.audio?.setBypass(v.bypass);
    }
  }

  get engine(): LiveTuneAudio | null {
    return this.audio;
  }

  /** Window handle for in-page checks. */
  get currentSource(): Source | null {
    return this.current;
  }

  private enqueue(job: () => Promise<unknown>): void {
    this.chain = this.chain.then(job).then(
      () => undefined,
      (e) => {
        console.error("live-tune job failed", e);
        this.shell.showMessage("error", `發生錯誤：${e instanceof Error ? e.message : String(e)}`);
      },
    );
  }

  /** Same queue as the shell's events, but the caller learns how the job ended (the MCP tools need that). */
  private enqueueResult<T>(job: () => Promise<T>, onError: (e: unknown) => T): Promise<T> {
    const done = this.chain.then(job).catch((e) => {
      console.error("live-tune job failed", e);
      return onError(e);
    });
    this.chain = done.then(() => undefined);
    return done;
  }

  /** Create the audio engine without starting an input, so a caller can look at the context (it stays suspended until a gesture). */
  prepare(): Promise<LiveTuneAudio> {
    return this.ensureAudio();
  }

  /** Press a source button from code: resolves when the switch has finished, with the message the person would have seen on failure. */
  requestSource(src: Source): Promise<SourceResult> {
    return this.enqueueResult(
      () => this.select(src),
      (e): SourceResult => ({ ok: false, kind: "error", text: e instanceof Error ? e.message : String(e) }),
    );
  }

  /** Press 停止 from code. */
  requestStop(): Promise<void> {
    return this.enqueueResult(
      () => this.stop(),
      () => undefined,
    );
  }

  private async ensureAudio(): Promise<LiveTuneAudio> {
    if (this.audio) return this.audio;
    this.starting ??= LiveTuneAudio.create({ voxUrl: this.voxUrl }).then(async (a) => {
      await this.useShifter(a, this.initialShifter(), false);
      a.setBypass(this.settings.bypass);
      this.audio = a;
      this.startLoops(a);
      return a;
    });
    return this.starting;
  }

  /** `?shifter=granular&window=0.03` or `?shifter=stretch&block=60` picks the engine for experiments; the default is DEFAULT_SHIFTER. */
  private initialShifter(): ShifterOptions {
    const q = new URLSearchParams(location.search);
    const kind = q.get("shifter");
    if (kind === "stretch") return { engine: "stretch", blockMs: Number(q.get("block") ?? 40) };
    if (kind === "granular") return { engine: "granular", windowSize: Number(q.get("window") ?? 0.04) };
    return DEFAULT_SHIFTER;
  }

  /** Swap the pitch shifter and re-measure its latency with an offline impulse through the same path. */
  async useShifter(audio: LiveTuneAudio, opts: ShifterOptions, measure = true): Promise<ImpulseResult> {
    await audio.setShifter(opts, this.settings.mix);
    this.glide.shift = 0;
    this.lastWritten = 0;
    const imp = await measureShifterImpulse(opts, audio.ctx.sampleRate);
    this.shifterImpulse = imp;
    void measure;
    return imp;
  }

  async changeShifter(opts: ShifterOptions): Promise<ImpulseResult> {
    return this.useShifter(await this.ensureAudio(), opts);
  }

  private applyMix(): void {
    const sh = this.audio?.shifter;
    if (sh) sh.params.wet.value = this.settings.mix;
  }

  /** One-off silent calibration of the detector's note-onset lag (after the context runs). */
  private calibrate(audio: LiveTuneAudio): void {
    if (this.calibrating || this.detectLagMs !== null) return;
    this.calibrating = true;
    void measureDetectionLag(audio.ctx, audio.testVoice).then(
      (r) => {
        this.detectLagMs = r.medianMs;
        this.calibrating = false;
      },
      (e) => {
        console.error("detection lag calibration failed", e);
        this.calibrating = false;
      },
    );
  }

  private async select(src: Source): Promise<SourceResult> {
    const myToken = ++this.token;
    this.shell.clearMessage();
    const audio = await this.ensureAudio();
    await audio.resume();
    this.calibrate(audio);
    if (src === "mic") {
      if (this.current === "mic" && audio.mic?.cells.state.value === "live") return { ok: true }; // already live
      let mic: MicrophoneInput;
      try {
        mic = await audio.openMic();
      } catch (e) {
        const f = micFailure(e);
        this.shell.showMessage(f.kind, f.text);
        this.shell.setSource(this.current); // the other inputs keep working: the previous source stays
        return { ok: false, ...f };
      }
      if (myToken !== this.token) {
        mic.dispose();
        return { ok: false, kind: "info", text: "superseded by a newer source request" };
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
    this.outErrors.length = 0;
    this.latencyReads = [];
    this.updateFootnote();
    return { ok: true };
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
    const click =
      this.clickRatio === null
        ? ""
        : `點擊比 ${this.clickRatio.toFixed(2)}（輸出最大相鄰取樣跳動 ÷ 輸入的，近 5 秒；1 左右代表沒有額外喀聲，漏看 ${this.missedPolls} 次）`;
    this.shell.setFootnote([this.micLine, click].filter(Boolean).join(" · ") || null);
  }

  /** The latency readout: input and output from the platform, processing from the impulse and the silent detector run. */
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
    // processing = what the shifter delays every sample (offline impulse, to the sample) + the detector's note-onset lag
    const imp = this.shifterImpulse;
    const shiftMs = this.settings.bypass ? 0 : imp ? (imp.peakSamples / imp.sampleRate) * 1000 : null;
    const processingMs = shiftMs === null ? null : shiftMs + (this.detectLagMs ?? 0);
    const procNote = imp
      ? `處理：${this.settings.bypass ? "略過修正，聲音不經移調（0 ms）" : `移調 ${imp.peakSamples} 個取樣（${shiftMs!.toFixed(1)} ms，離線脈衝量到，宣告值 ${imp.declaredSamples}）`}；偵測 ${
          this.detectLagMs === null ? "校準中" : `${this.detectLagMs.toFixed(1)} ms（新音符開始到偵測器讀出的靜音校準中位數）`
        }`
      : "處理：量測中";
    return { inputMs, outputMs, processingMs, detail: `${inputNote}。${procNote}。${outputNote}。` };
  }

  /**
   * The latency readout as data, each part labelled by where it comes from (what the shell shows as three numbers):
   *   measured = the app measured it (offline impulse through the same path; silent note-onset run of the detector);
   *   reported = the platform said so (AudioContext baseLatency / outputLatency, the mic track's `latency` setting);
   *   not-applicable = the input is generated in the page; unknown = the platform does not tell.
   */
  latencyReport(): LatencyReport | null {
    const audio = this.audio;
    if (!audio) return null;
    const ctx = audio.ctx;
    const outLat = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0;
    let input: LatencyPart;
    if (this.current === "mic" && audio.mic) {
      const r = audio.micReport();
      input =
        r.latency !== undefined
          ? { ms: r.latency * 1000, label: "reported", basis: "the microphone track's getSettings().latency" }
          : { ms: null, label: "unknown", basis: "the browser reports no input latency for this microphone track" };
    } else {
      input = { ms: 0, label: "not-applicable", basis: "the test voice and vox.mp3 are generated inside the page: no capture device" };
    }
    const imp = this.shifterImpulse;
    const shifter: LatencyPart = this.settings.bypass
      ? { ms: 0, label: "measured", basis: "bypass is on: the audio does not pass through the shifter" }
      : imp
        ? {
            ms: (imp.peakSamples / imp.sampleRate) * 1000,
            label: "measured",
            basis: `an impulse rendered offline through the same path peaks ${imp.peakSamples} samples later (the shifter declares ${imp.declaredSamples})`,
          }
        : { ms: null, label: "unknown", basis: "not measured yet" };
    const detection: LatencyPart =
      this.detectLagMs === null
        ? { ms: null, label: "unknown", basis: "the silent calibration run has not finished yet" }
        : {
            ms: this.detectLagMs,
            label: "measured",
            basis: "a silent run of the test voice: median time from a note start to the detector's first reading within 25 cents",
          };
    const output: LatencyPart =
      outLat > 0
        ? {
            ms: ((ctx.baseLatency ?? 0) + outLat) * 1000,
            label: "reported",
            basis: `AudioContext.baseLatency ${((ctx.baseLatency ?? 0) * 1000).toFixed(1)} ms + outputLatency ${(outLat * 1000).toFixed(1)} ms`,
          }
        : { ms: null, label: "unknown", basis: "AudioContext.outputLatency is not reported by this browser or device" };
    const known = (p: LatencyPart) => p.ms !== null;
    const audioPath = known(input) && known(shifter) && known(output) ? input.ms! + shifter.ms! + output.ms! : null;
    return {
      input,
      shifter,
      detection,
      output,
      audioPathMs: audioPath,
      shellTotalMs: audioPath !== null && known(detection) ? audioPath + detection.ms! : null,
      source: this.current,
      bypass: this.settings.bypass,
      blockMs: audio.shifterOptions?.engine === "stretch" ? (audio.shifterOptions.blockMs ?? 40) : null,
      sampleRate: ctx.sampleRate,
    };
  }

  // ---- per-frame loops --------------------------------------------------------------------------------

  /** The correction law, ~100 times a second: detected pitch -> glided shift -> `PitchShift.params.pitch`. */
  private control(audio: LiveTuneAudio): void {
    const t = audio.ctx.currentTime;
    const dt = Math.min(0.1, Math.max(0, t - this.lastControl));
    this.lastControl = t;
    if (dt === 0) return;
    const r = audio.tuner.cells.reading.value;
    const midi = r.voiced ? hzToMidi(r.hz) : null;
    const { shift, target } = this.glide.update(dt, midi, this.settings.key, this.settings.scale, this.settings.speedMs);
    this.applied = { shift: this.frozenShift ?? shift, target, midi };
    const sh = audio.shifter;
    if (sh && !this.settings.bypass && Math.abs(this.applied.shift - this.lastWritten) > 1e-3) {
      sh.params.pitch.value = this.applied.shift;
      this.lastWritten = this.applied.shift;
    }
  }

  private maxJump(scope: LiveTuneAudio["scopeIn"], buf: Float32Array<ArrayBuffer>): number {
    scope.readFloatWaveform(buf);
    let m = 0;
    for (let i = 1; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]! - buf[i - 1]!));
    return m;
  }

  private startLoops(audio: LiveTuneAudio): void {
    const meter = audio.engine.meter(audio.bus);
    const bufIn = audio.scopeIn.createFloatWaveformBuffer();
    const bufOut = audio.scopeOut.createFloatWaveformBuffer();
    // Record every distinct reading with the audio-clock time it reached the page (for the checks).
    this.stops.push(
      effect(() => {
        const r = audio.tuner.cells.reading.value;
        this.frames.push({ t: audio.ctx.currentTime, voiced: r.voiced, hz: r.hz, clarity: r.clarity });
        if (this.frames.length > 20000) this.frames.splice(0, 5000);
      }),
    );
    const control = setInterval(() => this.control(audio), 10);
    this.stops.push(() => clearInterval(control));
    let lastNumbers = 0;
    const centsOffScale = (hz: number) => {
      const m = hzToMidi(hz);
      return (m - nearestScaleNote(m, this.settings.key, this.settings.scale)) * 100;
    };
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (this.current === null) return;
      // input meter
      const lv = meter.value[0];
      this.shell.setInputLevel(lv ? dbToLevel(lv.hold) : 0);
      // click ratio: the largest sample-to-sample jump of the output against the dry input, over the last ~5 s of polls
      const nowMs = performance.now();
      if (this.lastPoll && nowMs - this.lastPoll > 40) this.missedPolls++; // a 2048-sample window covers ~43 ms
      this.lastPoll = nowMs;
      this.jumpIn.push(this.maxJump(audio.scopeIn, bufIn));
      this.jumpOut.push(this.maxJump(audio.scopeOut, bufOut));
      if (this.jumpIn.length > 300) {
        this.jumpIn.shift();
        this.jumpOut.shift();
      }
      const mi = Math.max(...this.jumpIn);
      this.clickRatio = mi > 1e-4 ? Math.max(...this.jumpOut) / mi : null;
      // detection display: read the latest reading every frame (the cell only changes when a field does)
      const r = audio.tuner.cells.reading.value;
      const t = audio.ctx.currentTime;
      if (r.voiced) {
        const detectedMidi = hzToMidi(r.hz);
        const target = nearestScaleNote(detectedMidi, this.settings.key, this.settings.scale);
        const cents = (detectedMidi - target) * 100;
        // the ribbon is where the corrected voice should sit: the detected pitch plus the shift now applied (the glide)
        this.shell.pushPitch({ time: t, detectedMidi, targetMidi: this.settings.bypass ? null : detectedMidi + this.applied.shift });
        this.shell.setNote({ detectedMidi, cents, targetMidi: target });
        this.rawErrors.push(Math.abs(cents));
        if (this.rawErrors.length > 600) this.rawErrors.shift();
      } else {
        this.shell.pushPitch({ time: t, detectedMidi: null, targetMidi: null });
        this.shell.setNote(null);
      }
      // the corrected needle and the 修正後 numbers come from the pitch detected on the output
      const o = audio.outTuner.cells.reading.value;
      const outCents = o.voiced ? centsOffScale(o.hz) : null;
      this.shell.setNeedles({
        raw: r.voiced ? (hzToMidi(r.hz) - nearestScaleNote(hzToMidi(r.hz), this.settings.key, this.settings.scale)) * 100 : null,
        corrected: outCents,
      });
      if (outCents !== null) {
        this.outErrors.push(Math.abs(outCents));
        if (this.outErrors.length > 600) this.outErrors.shift();
      }
      if (nowMs - lastNumbers > 250) {
        lastNumbers = nowMs;
        const lat = this.latencyParts(audio);
        const total =
          lat.inputMs !== null && lat.outputMs !== null && lat.processingMs !== null ? lat.inputMs + lat.processingMs + lat.outputMs : null;
        this.shell.setNumbers({
          before: { median: median(this.rawErrors), p90: percentile(this.rawErrors, 0.9) },
          after: { median: median(this.outErrors), p90: percentile(this.outErrors, 0.9) },
          latency: {
            totalMs: total,
            parts: [
              { label: "輸入", ms: lat.inputMs },
              { label: "處理", ms: lat.processingMs },
              { label: "輸出", ms: lat.outputMs },
            ],
            detail: lat.detail,
          },
        });
        this.updateFootnote();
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
