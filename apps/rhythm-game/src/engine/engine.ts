// The game engine, P1: music (one MidiClip on one Clock), the time the listener hears, calibration.
// P2 hooks in through `engine.input` (key events with context-time stamps) and reads
// `engine.songTimeAtContextTime`, `engine.heardSongTime`, `engine.calibration`.
import { createEngine as createAudioEngine } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { MidiClip } from "@audiorective/midi";
import { StepSequencer } from "@audiorective/sequencer";
import { deriveCharts, type Charts } from "./chart";
import { Kit, createSamplers, type ScheduleEntry } from "./kit";
import { buildSong, BPM, LEAD_IN_BEATS, SONG_BEATS, SPB } from "./song";
import { click } from "./voices";
import { createHitSamplers } from "./hits";

export type Phase = "idle" | "playing" | "paused" | "ended";
export type KeyInfo = {
  code: string;
  key: string;
  repeat: boolean;
  /** the DOM event's own timeStamp (performance.now timebase), when the key was pressed */
  timeStamp: number;
  /** the same instant on the audio clock, in the time the listener hears (see contextTimeOfTimeStamp) */
  contextTime: number;
  /** the same instant in song seconds (beat 0 = 0 s; negative in the lead-in), no calibration applied */
  songTime: number;
};
export type Offsets = { audioMs: number; visualMs: number };

/** min / mean over a stream of numbers (seconds) */
export class Stat {
  min = Infinity;
  max = -Infinity;
  sum = 0;
  count = 0;
  add(x: number) {
    this.min = Math.min(this.min, x);
    this.max = Math.max(this.max, x);
    this.sum += x;
    this.count++;
  }
  get mean() {
    return this.count ? this.sum / this.count : NaN;
  }
  reset() {
    this.min = Infinity;
    this.max = -Infinity;
    this.sum = 0;
    this.count = 0;
  }
}

const LS_AUDIO = "rg-cal-audio-ms";
const LS_VISUAL = "rg-cal-visual-ms";
const lsGet = (k: string) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? 0 : Number(v) || 0;
  } catch {
    return 0;
  }
};
const lsSet = (k: string, v: number) => {
  try {
    localStorage.setItem(k, String(v));
  } catch {
    /* storage may be blocked */
  }
};

export function createGameEngine() {
  const audio = createAudioEngine((ctx, { defineGraph }) => {
    const samplers = { ...createSamplers(ctx), ...createHitSamplers(ctx) };
    defineGraph(() => Object.values(samplers).map((s) => [s, ctx.destination] as [typeof s, AudioDestinationNode]));
    return { ...samplers };
  });
  const ctx = audio.core.context;
  const samplers = { kick: audio.kick, snare: audio.snare, hat: audio.hat, crash: audio.crash, clap: audio.clap, bass: audio.bass, lead: audio.lead };
  const hitSamplers = { hitCentre: audio.hitCentre, hitRim: audio.hitRim };

  // ---- the song: one note list, played by the clock, charted from the same list ------------------
  const kit = new Kit(ctx, samplers);
  const clip = new MidiClip(buildSong(), { instrument: kit });
  const charts: Charts = deriveCharts(clip.notes.value);

  const margin = new Stat(); // queue-to-play margin of every note-on, seconds
  const stallMargin = new Stat(); // same, but reset by the caller around an experiment
  kit.onSchedule = (e) => {
    margin.add(e.margin);
    stallMargin.add(e.margin);
  };

  // lookAhead 0.3 s covers a 200 ms main-thread stall without a miss (the default 0.1 s does not)
  const clock = new Clock({
    context: ctx,
    bpm: BPM,
    lookAhead: 0.3,
    maxLookAhead: 0.8,
    onMiss: (gap) => console.warn("clock miss", gap),
  });
  clock.attach(clip);
  const timeline = clock.timeline;

  // ---- state ----------------------------------------------------------------------------------------
  let phase: Phase = "idle";
  let floorBeat = -LEAD_IN_BEATS; // the heard position never goes below this (nothing is audible yet)
  const offsets: Offsets = { audioMs: lsGet(LS_AUDIO), visualMs: lsGet(LS_VISUAL) };
  const listeners = new Map<string, Set<(p: never) => void>>();
  const emit = (name: string, p?: unknown) => {
    for (const h of [...(listeners.get(name) ?? [])]) (h as (p: unknown) => void)(p);
  };

  // ---- the time the listener hears ------------------------------------------------------------------
  /** engine.core.perceivedTime as the library reports it: currentTime minus latencies. It moves in steps of one
   *  render callback (about 10 ms here), so on its own it makes a 60 Hz picture stutter. */
  const perceivedTime = () => audio.core.perceivedTime;
  /** The audio-context time the listener hears at performance.now() time `perf`, from the platform's own
   *  (contextTime, performanceTime) pair of getOutputTimestamp(): smooth between pair updates, and the same
   *  mapping serves drawing and key events. Falls back to perceivedTime when the platform reports no pair. */
  const ring: number[] = []; // recent (contextTime - performanceTime) offsets, one per platform pair update
  let lastPairCtx = -1;
  function heardContextTime(perf = performance.now()): number {
    const o = ctx.getOutputTimestamp();
    if (!o.contextTime || !o.performanceTime) return perceivedTime() + (perf - performance.now()) / 1000;
    if (o.contextTime !== lastPairCtx) {
      lastPairCtx = o.contextTime;
      ring.push(o.contextTime - o.performanceTime / 1000);
      if (ring.length > 21) ring.shift();
    }
    // the median of recent pair offsets: one stale or late pair (seen about 1 frame in 100) must not move the picture
    const sorted = [...ring].sort((a, b) => a - b);
    return sorted[sorted.length >> 1] + perf / 1000;
  }
  /** beat the listener hears right now. Never goes backwards while playing, and holds at the floor while nothing is audible. */
  function heardBeat(): number {
    if (phase === "playing") floorBeat = Math.max(floorBeat, timeline.timeToBeat(heardContextTime()));
    return floorBeat;
  }
  const heardSongTime = () => heardBeat() * SPB;
  /** the `now` to hand to shell.draw: heard time plus the visual calibration offset */
  const drawTime = () => heardSongTime() + offsets.visualMs / 1000;
  /** song seconds at an audio-context time (playing only; pass the time a note was scheduled for) */
  const songTimeAtContextTime = (t: number) => timeline.timeToBeat(t) * SPB;

  /** event.timeStamp (performance.now timebase) -> audio-context time on the heard axis */
  const contextTimeOfTimeStamp = (ts: number) => heardContextTime(ts);
  const songTimeOfTimeStamp = (ts: number) => songTimeAtContextTime(contextTimeOfTimeStamp(ts));

  // ---- transport ---------------------------------------------------------------------------------------
  async function start() {
    stopCalibration();
    await audio.core.resume(); // from the click that started the game
    ring.length = 0;
    clock.stop();
    stallMargin.reset();
    floorBeat = -LEAD_IN_BEATS;
    clock.start(ctx.currentTime + 0.15, -LEAD_IN_BEATS);
    phase = "playing";
    emit("start");
  }
  function pause() {
    if (phase !== "playing") return;
    clock.pause();
    // floorBeat already holds the position the listener last saw; the picture holds there
    phase = "paused";
    emit("pause");
  }
  function resume() {
    if (phase !== "paused") return;
    clock.resume();
    // pause() cancelled the notes already queued ahead; resume() does not queue them again, refresh() does
    void clock.refresh();
    phase = "playing";
    emit("resume");
  }
  async function restart() {
    await start();
    emit("restart");
  }
  function stop() {
    clock.stop();
    phase = "idle";
    floorBeat = -LEAD_IN_BEATS;
  }
  /** called once per frame by the loop: end of song detection */
  function tick() {
    if (phase === "playing" && heardBeat() >= SONG_BEATS + 0.5) {
      clock.stop();
      phase = "ended";
      floorBeat = SONG_BEATS;
      emit("ended");
    }
  }

  // ---- platform report -----------------------------------------------------------------------------------
  const ms = (s: number) => `${(s * 1000).toFixed(1)} ms`;
  function platform() {
    const o = ctx.getOutputTimestamp();
    const outLat = (ctx as AudioContext & { outputLatency?: number }).outputLatency;
    return {
      sampleRate: ctx.sampleRate,
      state: ctx.state,
      baseLatency: typeof ctx.baseLatency === "number" ? ctx.baseLatency : null,
      outputLatency: typeof outLat === "number" ? outLat : null,
      outputTimestamp: o.contextTime || o.performanceTime ? { contextTime: o.contextTime ?? 0, performanceTime: o.performanceTime ?? 0 } : null,
      currentTime: ctx.currentTime,
      graphLatencySamples: audio.core.latency.value,
      perceivedTime: perceivedTime(),
    };
  }
  function readoutRows() {
    const p = platform();
    const nr = "未回報";
    const rows = [
      { label: "取樣率", value: `${p.sampleRate} Hz · ${p.state}` },
      { label: "基礎延遲", value: p.baseLatency === null ? nr : ms(p.baseLatency) },
      { label: "輸出延遲", value: p.outputLatency === null ? nr : p.outputLatency === 0 ? "0.0 ms（平台回報 0）" : ms(p.outputLatency) },
      {
        label: "輸出時間戳",
        value: p.outputTimestamp
          ? `ctx ${p.outputTimestamp.contextTime.toFixed(3)} s · 領先 ${ms(p.currentTime - p.outputTimestamp.contextTime)}`
          : nr,
      },
      {
        label: "聽到時間（時間戳 − perceivedTime）",
        value: p.outputTimestamp ? `${((heardContextTime() - perceivedTime()) * 1000).toFixed(1)} ms` : nr,
      },
      { label: "圖延遲", value: `${((p.graphLatencySamples / p.sampleRate) * 1000).toFixed(1)} ms` },
      { label: "調度餘裕", value: margin.count ? `最小 ${ms(margin.min)} · 平均 ${ms(margin.mean)} (${margin.count})` : "尚無" },
      { label: "調度落後", value: `${clock.misses.value} 次` },
      { label: "聽到的位置", value: `${heardSongTime().toFixed(3)} s` },
      {
        label: "校準（聽覺／視覺）",
        value: `${offsets.audioMs >= 0 ? "+" : ""}${offsets.audioMs.toFixed(1)} / ${offsets.visualMs >= 0 ? "+" : ""}${offsets.visualMs.toFixed(1)} ms`,
      },
    ];
    return rows;
  }

  // ---- calibration ------------------------------------------------------------------------------------------
  type Cal = {
    kind: "audio" | "visual";
    times: number[]; // click or flash times (ctx time, heard axis), ascending
    offsets: number[]; // ms, one per counted tap
    sink: CalSink;
    stop: () => void;
    nextFlash?: number;
  };
  type CalSink = {
    status(text: string): void;
    tap(index: number, offsetMs: number): void;
    result(r: { medianMs: number; spreadMs: number }): void;
    flashAt?(t: number): void;
  };
  const COUNT_IN = 4; // clicks (or flashes) the player only listens to
  const TAPS = 8;
  let cal: Cal | null = null;

  function stopCalibration() {
    cal?.stop();
    cal = null;
  }
  function median(xs: number[]) {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function spread(xs: number[]) {
    const mu = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - mu) ** 2, 0) / xs.length);
  }

  /** click track on its own Clock + StepSequencer: 4 beats per bar, first one accented, 120 BPM */
  async function startAudioCalibration(sink: CalSink) {
    stopCalibration();
    sink.status("準備中…");
    await audio.core.resume();
    const times: number[] = [];
    const seen = new Set<number>();
    const seq = new StepSequencer(
      { click: { pattern: "XXXX", rate: "4n", sound: click } },
      {
        context: ctx,
        onHit: (hit) => {
          const key = Math.round(hit.beat * 1000);
          if (!seen.has(key)) {
            seen.add(key);
            times.push(hit.when);
          }
        },
      },
    );
    seq.lanes.click.steps[0].pitch = 7;
    seq.lanes.click.output.connect(ctx.destination);
    const cclock = new Clock({ context: ctx, bpm: BPM, lookAhead: 0.3 });
    cclock.attach(seq);
    cclock.start(ctx.currentTime + 0.4);
    const c: Cal = {
      kind: "audio",
      times,
      offsets: [],
      sink,
      stop: () => {
        cclock.stop();
        cclock.dispose();
        seq.dispose();
      },
    };
    cal = c;
    sink.status(`先聽 ${COUNT_IN} 下，再跟著敲空白鍵`);
  }

  /** a flash every 0.5 s, on the same axis and path as the notes */
  function startVisualCalibration(sink: CalSink) {
    stopCalibration();
    const first = heardContextTime() + 1.2;
    const c: Cal = { kind: "visual", times: [first], offsets: [], sink, stop: () => {}, nextFlash: first };
    cal = c;
    sink.flashAt?.(first);
    sink.status(`先看 ${COUNT_IN} 下，再跟著敲空白鍵`);
  }
  /** per frame during visual calibration: arm the next flash once the current one has finished */
  function calibrationFrame() {
    if (!cal || cal.kind !== "visual" || cal.nextFlash === undefined || cal.offsets.length >= TAPS) return;
    if (heardContextTime() > cal.nextFlash + 0.2) {
      cal.nextFlash += 0.5;
      cal.times.push(cal.nextFlash);
      cal.sink.flashAt?.(cal.nextFlash);
    }
  }

  function calibrationTap(ts: number) {
    if (!cal || cal.offsets.length >= TAPS) return;
    const t = contextTimeOfTimeStamp(ts);
    let best = -1;
    for (let i = 0; i < cal.times.length; i++) if (best < 0 || Math.abs(cal.times[i] - t) < Math.abs(cal.times[best] - t)) best = i;
    if (best < 0 || Math.abs(cal.times[best] - t) > 0.25) return cal.sink.status("離拍點太遠，再試一次");
    if (best < COUNT_IN) return cal.sink.status(`先聽 ${COUNT_IN} 下，再跟著敲空白鍵`);
    const off = (t - cal.times[best]) * 1000;
    cal.offsets.push(off);
    cal.sink.tap(cal.offsets.length - 1, off);
    cal.sink.status(`第 ${cal.offsets.length} / ${TAPS} 下`);
    if (cal.offsets.length === TAPS) {
      const result = { medianMs: median(cal.offsets), spreadMs: spread(cal.offsets) };
      cal.stop();
      cal.sink.result(result);
    }
  }

  function applyCalibration(kind: "audio" | "visual", medianMs: number) {
    if (kind === "audio") {
      offsets.audioMs = medianMs;
      lsSet(LS_AUDIO, medianMs);
    } else {
      offsets.visualMs = medianMs;
      lsSet(LS_VISUAL, medianMs);
    }
    stopCalibration();
    emit("calibration", { ...offsets });
  }

  // ---- keys -----------------------------------------------------------------------------------------------
  const keyDown = new Set<(k: KeyInfo) => void>();
  const keyUp = new Set<(k: KeyInfo) => void>();
  const info = (e: KeyboardEvent): KeyInfo => {
    const contextTime = contextTimeOfTimeStamp(e.timeStamp);
    return { code: e.code, key: e.key, repeat: e.repeat, timeStamp: e.timeStamp, contextTime, songTime: songTimeAtContextTime(contextTime) };
  };
  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (cal && e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) calibrationTap(e.timeStamp);
      return;
    }
    if (phase === "playing") for (const h of keyDown) h(info(e));
  }
  function onKeyUp(e: KeyboardEvent) {
    if (phase === "playing" || phase === "paused") for (const h of keyUp) h(info(e));
  }
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);

  return {
    ctx,
    audio,
    clock,
    clip,
    kit,
    samplers,
    hitSamplers,
    charts,
    margin,
    stallMargin,
    offsets,
    get phase() {
      return phase;
    },
    start,
    pause,
    resume,
    restart,
    stop,
    tick,
    heardBeat,
    heardSongTime,
    drawTime,
    perceivedTime,
    heardContextTime,
    songTimeAtContextTime,
    contextTimeOfTimeStamp,
    songTimeOfTimeStamp,
    platform,
    readoutRows,
    startAudioCalibration,
    startVisualCalibration,
    calibrationFrame,
    stopCalibration,
    applyCalibration,
    get calibrating() {
      return cal?.kind ?? null;
    },
    /** key hooks for P2 judging */
    input: {
      onKeyDown: (fn: (k: KeyInfo) => void) => (keyDown.add(fn), () => keyDown.delete(fn)),
      onKeyUp: (fn: (k: KeyInfo) => void) => (keyUp.add(fn), () => keyUp.delete(fn)),
    },
    on: (name: "start" | "pause" | "resume" | "restart" | "ended" | "calibration", fn: (p: never) => void) => {
      const set = listeners.get(name) ?? new Set();
      set.add(fn);
      listeners.set(name, set);
      return () => set.delete(fn);
    },
    scheduleLog: (): readonly ScheduleEntry[] => kit.log,
    calibrationTimes: () => cal?.times.slice() ?? [],
  };
}
export type GameEngine = ReturnType<typeof createGameEngine>;
