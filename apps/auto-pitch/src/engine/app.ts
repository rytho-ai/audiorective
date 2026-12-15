// App glue: shell events <-> audio. Input selection, the input meter, detection display, mic failures, the latency readout.
import { effect } from "@audiorective/core";
import type { MicrophoneInput } from "@audiorective/recorder";
import type { MessageKind, Scale, Shell, Source } from "../shell/types";
import { DEFAULT_SHIFTER, AutoPitchAudio, type MicReport, type ShifterOptions } from "./audio";
import { loopLagMs, pitchAt, ShiftGlide, type TimedPitch } from "./corrector";
import { measureShifterImpulse, type ImpulseResult } from "./latency";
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
      return {
        kind: "denied",
        text: "Microphone permission was denied. Allow microphone access in the browser address bar and try again, or switch to Test voice or Vocal recording.",
      };
    case "NotFoundError":
    case "OverconstrainedError":
      return { kind: "no-device", text: "No microphone found. Plug one in and try again, or switch to Test voice or Vocal recording." };
    case "NotReadableError":
      return { kind: "error", text: "The microphone is in use by another app and could not be opened. Close that app, or switch to another source." };
    default:
      return {
        kind: "error",
        text: `Could not open the microphone (${name || (e instanceof Error ? e.message : String(e))}). Other sources still work.`,
      };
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

export class AutoPitchApp {
  settings: AppSettings = { key: 0, scale: "major", speedMs: 25, mix: 1, bypass: false };
  /** Every distinct detector reading, for checks (bounded). */
  readonly frames: DetectedFrame[] = [];
  /** |cents off the nearest scale note| of the dry input, last voiced frames. */
  private readonly rawErrors: number[] = [];
  /** The same for the pitch detected on the output. */
  private readonly outErrors: number[] = [];
  private readonly glide = new ShiftGlide();
  /** Every reading of the dry-input detector with the context time of the audio it describes (`reading.time`), ~2 s. */
  private readonly history: TimedPitch[] = [];
  private lastControl = 0;
  private lastWritten = 0;
  /** What the control loop last decided (for the display and the tools). */
  applied = { shift: 0, target: null as number | null, midi: null as number | null };
  /** Impulse measurement of the active shifter. */
  shifterImpulse: ImpulseResult | null = null;
  /** Test hook: hold the shift at this many semitones instead of correcting (null = correct). */
  frozenShift: number | null = null;
  private audio: AutoPitchAudio | null = null;
  private starting: Promise<AutoPitchAudio> | null = null;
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

  /** The audio engine (null until the first input starts). */
  get engine(): AutoPitchAudio | null {
    return this.audio;
  }

  /** The input that is selected (null = none). */
  get currentSource(): Source | null {
    return this.current;
  }

  private enqueue(job: () => Promise<unknown>): void {
    this.chain = this.chain.then(job).then(
      () => undefined,
      (e) => {
        console.error("auto-pitch job failed", e);
        this.shell.showMessage("error", `Error: ${e instanceof Error ? e.message : String(e)}`);
      },
    );
  }

  /** Same queue as the shell's events, but the caller learns how the job ended (the MCP tools need that). */
  private enqueueResult<T>(job: () => Promise<T>, onError: (e: unknown) => T): Promise<T> {
    const done = this.chain.then(job).catch((e) => {
      console.error("auto-pitch job failed", e);
      return onError(e);
    });
    this.chain = done.then(() => undefined);
    return done;
  }

  /** Create the audio engine without starting an input, so a caller can look at the context (it stays suspended until a gesture). */
  prepare(): Promise<AutoPitchAudio> {
    return this.ensureAudio();
  }

  /** Press a source button from code: resolves when the switch has finished, with the message the person would have seen on failure. */
  requestSource(src: Source): Promise<SourceResult> {
    return this.enqueueResult(
      () => this.select(src),
      (e): SourceResult => ({ ok: false, kind: "error", text: e instanceof Error ? e.message : String(e) }),
    );
  }

  /** Press Stop from code. */
  requestStop(): Promise<void> {
    return this.enqueueResult(
      () => this.stop(),
      () => undefined,
    );
  }

  private async ensureAudio(): Promise<AutoPitchAudio> {
    if (this.audio) return this.audio;
    this.starting ??= AutoPitchAudio.create({ voxUrl: this.voxUrl }).then(async (a) => {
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
  async useShifter(audio: AutoPitchAudio, opts: ShifterOptions, measure = true): Promise<ImpulseResult> {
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

  private async select(src: Source): Promise<SourceResult> {
    const myToken = ++this.token;
    this.shell.clearMessage();
    const audio = await this.ensureAudio();
    await audio.resume();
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
  private watchMic(audio: AutoPitchAudio, mic: MicrophoneInput): void {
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
          this.shell.showMessage(
            "unplugged",
            "The microphone was disconnected (it may have been unplugged). Reconnect it and press Microphone, or switch to Test voice or Vocal recording.",
          );
        });
      });
    });
    this.stops.push(stop);
  }

  private describeMic(r: MicReport): string {
    const onoff = (v: boolean | undefined) => (v === false ? "off" : v === true ? "on" : "unknown");
    const off3 = r.echoCancellation === false && r.noiseSuppression === false && r.autoGainControl === false;
    return (
      `Microphone "${r.label || "?"}": echo cancellation ${onoff(r.echoCancellation)} · noise suppression ${onoff(r.noiseSuppression)} · auto gain ${onoff(r.autoGainControl)}` +
      ` · ${r.sampleRate ?? "?"} Hz · ${r.channelCount ?? "?"} ch${off3 ? "" : " (warning: the browser did not turn off voice processing)"}`
    );
  }

  private updateFootnote(): void {
    // No live click readout: a click can only be told from the voice's own steep edges by comparing with the dry input over a second or more,
    // which costs too much for the page's thread. The agent tool `measure` reports it from recorded audio (click-meter.ts).
    this.shell.setFootnote(this.micLine || null);
  }

  /** The latency readout: input and output from the platform, processing from the impulse and the detector's declared window and hop. */
  private latencyParts(audio: AutoPitchAudio) {
    let inputMs: number | null = 0; // test voice and vox.mp3 are generated in the page: no capture device, no input latency
    let inputNote = "Test voice and vocal recording are generated in the page, so there is no input device latency";
    if (this.current === "mic" && audio.mic) {
      const r = audio.micReport();
      inputMs = r.latency !== undefined ? r.latency * 1000 : null;
      inputNote =
        r.latency !== undefined
          ? `Microphone track reports input latency ${(r.latency * 1000).toFixed(1)} ms`
          : "The browser did not report microphone input latency (no latency in track settings)";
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
      `Output: baseLatency ${(base * 1000).toFixed(1)} ms + outputLatency ${outLat > 0 ? (outLat * 1000).toFixed(1) + " ms" : "not reported"}` +
      (heardMedian !== null
        ? `; time comparison (currentTime − heard) median ${heardMedian.toFixed(1)} ms, including graph latency ${((audio.engine.latency.value / ctx.sampleRate) * 1000).toFixed(1)} ms`
        : "");
    // processing = what the shifter delays every sample (offline impulse, to the sample) + the detector's note-onset lag
    const imp = this.shifterImpulse;
    const shiftMs = this.settings.bypass ? 0 : imp ? (imp.peakSamples / imp.sampleRate) * 1000 : null;
    const detectMs = audio.tuner.detectionLatency * 1000;
    const processingMs = shiftMs === null ? null : shiftMs + detectMs;
    const procNote = imp
      ? `Processing: ${this.settings.bypass ? "bypassed, audio is not pitch-shifted (0 ms)" : `pitch shift ${imp.peakSamples} samples (${shiftMs!.toFixed(1)} ms, measured with an offline impulse, declared ${imp.declaredSamples})`}; detection ${detectMs.toFixed(1)} ms (detector declares: window ${(audio.tuner.window * 1000).toFixed(1)} + hop ${(audio.tuner.hop * 1000).toFixed(1)}, worst case; the correction loop also compensates by predicting ahead)`
      : "Processing: measuring";
    return { inputMs, outputMs, processingMs, detail: `${inputNote}. ${procNote}. ${outputNote}.` };
  }

  /**
   * The latency readout as data, each part labelled by where it comes from (what the shell shows as three numbers):
   *   measured = the app measured it (offline impulse through the same path);
   *   reported = the platform or the library said so (AudioContext baseLatency / outputLatency, the mic track's `latency` setting, LivePitch.detectionLatency);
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
    const tuner = audio.tuner;
    const detection: LatencyPart = {
      ms: tuner.detectionLatency * 1000,
      label: "reported",
      basis: `LivePitch.detectionLatency: one analysis window (${(tuner.window * 1000).toFixed(1)} ms) plus one hop (${(tuner.hop * 1000).toFixed(1)} ms), the worst case from a new sound to the reading that reports it; it leaves out the hand-off to the page`,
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
  private control(audio: AutoPitchAudio): void {
    const t = audio.ctx.currentTime;
    const dt = Math.min(0.1, Math.max(0, t - this.lastControl));
    this.lastControl = t;
    if (dt === 0) return;
    const latencyMs = ((audio.shifter?.latency.value ?? 0) / audio.ctx.sampleRate) * 1000;
    const midi = pitchAt(this.history, t - loopLagMs(latencyMs) / 1000);
    const { shift, target } = this.glide.update(dt, midi, this.settings.key, this.settings.scale, this.settings.speedMs);
    this.applied = { shift: this.frozenShift ?? shift, target, midi };
    const sh = audio.shifter;
    if (sh && !this.settings.bypass && Math.abs(this.applied.shift - this.lastWritten) > 1e-3) {
      sh.params.pitch.value = this.applied.shift;
      this.lastWritten = this.applied.shift;
    }
  }

  private startLoops(audio: AutoPitchAudio): void {
    const meter = audio.engine.meter(audio.bus);
    // Record every distinct reading with the audio-clock time it reached the page (for the tools).
    this.stops.push(
      effect(() => {
        const r = audio.tuner.cells.reading.value;
        this.frames.push({ t: audio.ctx.currentTime, voiced: r.voiced, hz: r.hz, clarity: r.clarity });
        this.history.push({ time: r.time, midi: r.voiced ? hzToMidi(r.hz) : null });
        while (this.history.length > 400) this.history.shift();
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
      const nowMs = performance.now();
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
      // the corrected needle and the "Error after" numbers come from the pitch detected on the output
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
              { label: "Input", ms: lat.inputMs },
              { label: "Processing", ms: lat.processingMs },
              { label: "Output", ms: lat.outputMs },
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
