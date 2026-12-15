// The game engine: the music (one MidiClip on one Clock), the time the listener hears, calibration and key events.
// Judging (play.ts) hooks in through `engine.input` (key events with context-time stamps) and reads `engine.heardSongTime`
// and `engine.offsets`.
// Page time <-> audio time is the library's `engine.time` (TimeMap); nothing here maps clocks by hand.
import { createEngine as createAudioEngine } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { StepSequencer } from "@audiorective/sequencer";
import { createSamplers, type ScheduleEntry } from "./kit";
import { CLOCK_OPTIONS, createMusic } from "./music";
import { BPM, LEAD_IN_BEATS, SONG_BEATS, SPB } from "./song";
import { click } from "./voices";
import { createHitSamplers } from "./hits";
import { COUNT_IN, createTapRun, type CalResult, type CalSink, type TapRun } from "./calibration";

export type Phase = "idle" | "playing" | "paused" | "ended";
export type KeyInfo = {
  code: string;
  key: string;
  repeat: boolean;
  /** the DOM event's own timeStamp (performance.now timebase), when the key was pressed */
  timeStamp: number;
  /** the same instant on the audio clock, in the time the listener hears (`engine.time.heardAt(timeStamp)`) */
  contextTime: number;
  /** the same instant in song seconds (beat 0 = 0 s; negative in the lead-in), no calibration applied */
  songTime: number;
};
export type Offsets = { audioMs: number; visualMs: number };
export type { CalResult, CalSink };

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

/** Events that count as a user gesture for the browser's autoplay rule (a key, a mouse button, a finger lifting) */
export const GESTURE_EVENTS = ["pointerdown", "pointerup", "click", "keydown", "touchend"] as const;

export function createGameEngine() {
  const audio = createAudioEngine((ctx, { defineGraph }) => {
    const samplers = { ...createSamplers(ctx), ...createHitSamplers(ctx) };
    defineGraph(() => Object.values(samplers).map((s) => [s, ctx.destination] as [typeof s, AudioDestinationNode]));
    return { ...samplers };
  });
  const ctx = audio.core.context;
  // The first gesture anywhere on the page resumes the audio (not only the Start button), so a person or an agent that
  // clicks the page once has working sound. The library re-arms it if the context suspends again.
  const stopAutoStart = audio.core.autoStart(window, { events: GESTURE_EVENTS });
  const samplers = { kick: audio.kick, snare: audio.snare, hat: audio.hat, crash: audio.crash, clap: audio.clap, bass: audio.bass, lead: audio.lead };
  const hitSamplers = { hitCentre: audio.hitCentre, hitRim: audio.hitRim };

  // ---- the song: one note list, played by the clock, charted from the same list ------------------
  const { kit, clip, charts } = createMusic(ctx, samplers);

  const margin = new Stat(); // queue-to-play margin of every note-on, seconds
  const stallMargin = new Stat(); // same, but reset by the caller around an experiment
  kit.onSchedule = (e) => {
    margin.add(e.margin);
    stallMargin.add(e.margin);
  };

  const clock = new Clock({
    context: ctx,
    ...CLOCK_OPTIONS,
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

  // ---- the time the listener hears: the library's TimeMap ------------------------------------------------
  const time = audio.core.time;
  /** beat the listener hears right now. Never goes backwards while playing, and holds at the floor while nothing is audible. */
  function heardBeat(): number {
    if (phase === "playing") floorBeat = Math.max(floorBeat, timeline.timeToBeat(time.heard));
    return floorBeat;
  }
  const heardSongTime = () => heardBeat() * SPB;
  /** the `now` to hand to shell.draw: heard time plus the visual calibration offset */
  const drawTime = () => heardSongTime() + offsets.visualMs / 1000;
  /** song seconds at an audio-context time (playing only; pass the time a note was scheduled for) */
  const songTimeAtContextTime = (t: number) => timeline.timeToBeat(t) * SPB;

  // ---- transport ---------------------------------------------------------------------------------------
  async function start() {
    stopCalibration();
    await audio.core.resume(); // from the click that started the game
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
    clock.resume(); // queues the look-ahead again from the paused beat; the paused beat sounds one tickInterval later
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
      heard: time.heard,
    };
  }
  function readoutRows() {
    const p = platform();
    const nr = "not reported";
    const rows = [
      { label: "Sample rate", value: `${p.sampleRate} Hz · ${p.state}` },
      { label: "Base latency", value: p.baseLatency === null ? nr : ms(p.baseLatency) },
      { label: "Output latency", value: p.outputLatency === null ? nr : p.outputLatency === 0 ? "0.0 ms (platform reports 0)" : ms(p.outputLatency) },
      {
        label: "Output timestamp",
        value: p.outputTimestamp
          ? `ctx ${p.outputTimestamp.contextTime.toFixed(3)} s · ahead ${ms(p.currentTime - p.outputTimestamp.contextTime)}`
          : nr,
      },
      {
        label: "Heard time (time map − (currentTime − output latency))",
        value: p.outputLatency === null ? nr : `${((p.heard - (p.currentTime - p.outputLatency)) * 1000).toFixed(1)} ms`,
      },
      { label: "Graph latency", value: `${((p.graphLatencySamples / p.sampleRate) * 1000).toFixed(1)} ms` },
      { label: "Scheduling margin", value: margin.count ? `min ${ms(margin.min)} · mean ${ms(margin.mean)} (${margin.count})` : "none yet" },
      { label: "Scheduling misses", value: `${clock.misses.value}` },
      { label: "Heard position", value: `${heardSongTime().toFixed(3)} s` },
      {
        label: "Calibration (audio / visual)",
        value: `${offsets.audioMs >= 0 ? "+" : ""}${offsets.audioMs.toFixed(1)} / ${offsets.visualMs >= 0 ? "+" : ""}${offsets.visualMs.toFixed(1)} ms`,
      },
    ];
    return rows;
  }

  // ---- calibration ------------------------------------------------------------------------------------------
  let cal: TapRun | null = null;

  function stopCalibration() {
    cal?.stop();
    cal = null;
  }
  const watchFrom = (since: number) => time.watch({ since });

  /** click track on its own Clock + StepSequencer: 4 beats per bar, first one accented, 120 BPM */
  async function startAudioCalibration(sink: CalSink) {
    stopCalibration();
    sink.status("Getting ready…");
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
    cal = createTapRun({
      kind: "audio",
      times,
      sink,
      heardAt: time.heardAt.bind(time),
      watch: watchFrom,
      stop: () => {
        cclock.stop();
        cclock.dispose();
        seq.dispose();
      },
    });
    sink.status(`Listen to ${COUNT_IN} clicks, then tap Space along`);
  }

  /** a flash every 0.5 s, on the same axis and path as the notes; each next flash is armed when the last one is heard to end */
  function startVisualCalibration(sink: CalSink) {
    stopCalibration();
    const first = time.heard + 1.2;
    let cancel = () => {};
    const c: TapRun = createTapRun({
      kind: "visual",
      times: [first],
      sink,
      heardAt: time.heardAt.bind(time),
      watch: watchFrom,
      stop: () => cancel(),
    });
    const armNext = (flash: number) => {
      cancel = time.atHeard(flash + 0.2, () => {
        if (cal !== c || c.done) return;
        c.times.push(flash + 0.5);
        sink.flashAt?.(flash + 0.5);
        armNext(flash + 0.5);
      });
    };
    cal = c;
    sink.flashAt?.(first);
    armNext(first);
    sink.status(`Watch ${COUNT_IN} flashes, then tap Space along`);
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
    const contextTime = time.heardAt(e.timeStamp);
    return { code: e.code, key: e.key, repeat: e.repeat, timeStamp: e.timeStamp, contextTime, songTime: songTimeAtContextTime(contextTime) };
  };
  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (cal && e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) cal.tap(e.timeStamp);
      return;
    }
    if (phase === "playing") for (const h of keyDown) h(info(e));
  }
  function onKeyUp(e: KeyboardEvent) {
    if (phase === "playing" || phase === "paused") for (const h of keyUp) h(info(e));
  }
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  /** stops the clock and calibration, removes the key listeners and the gesture hook, and closes the audio context */
  function dispose() {
    stopCalibration();
    clock.dispose();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    stopAutoStart();
    audio.core.dispose();
    phase = "idle";
  }

  return {
    ctx,
    time,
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
    dispose,
    tick,
    heardBeat,
    heardSongTime,
    drawTime,
    songTimeAtContextTime,
    platform,
    readoutRows,
    startAudioCalibration,
    startVisualCalibration,
    stopCalibration,
    applyCalibration,
    get calibrating() {
      return cal?.kind ?? null;
    },
    /** key hooks for judging */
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
