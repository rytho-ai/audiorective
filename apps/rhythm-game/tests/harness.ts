// A deterministic event feed for the judging tests: a fake engine (a song clock the test moves, key events with the
// song time the test gives them) and a fake shell that records what judging told it. No audio, no real time.
import { MidiClip } from "@audiorective/midi";
import { deriveCharts } from "../src/engine/chart";
import { createPlay } from "../src/engine/play";
import { buildSong } from "../src/engine/song";
import type { GameEngine, KeyInfo, Phase } from "../src/engine/engine";
import type { DrumNote, HighwayNote, Layout, Shell } from "../src/shell";

export type Shown = { kind: string; offsetMs?: number | null };

export function makeHarness(charts: { drum: DrumNote[]; highway: HighwayNote[] }, opts: { audioMs?: number; layout?: Layout } = {}) {
  let now = -2; // song seconds the listener hears
  let phase: Phase = "playing";
  let layout: Layout = opts.layout ?? "drum";
  const handlers: Record<string, Set<() => void>> = {};
  const downs = new Set<(k: KeyInfo) => void>();
  const ups = new Set<(k: KeyInfo) => void>();
  const shown: Shown[] = [];
  const marks = new Map<string | number, "hit" | "miss">();
  const triggers = { centre: 0, rim: 0 };
  let score = 0;
  let combo = 0;

  const engine = {
    charts,
    offsets: { audioMs: opts.audioMs ?? 0, visualMs: 0 },
    get phase() {
      return phase;
    },
    heardSongTime: () => now,
    ctx: { currentTime: 0 },
    time: { heardAt: () => 0 },
    hitSamplers: {
      hitCentre: { trigger: () => void triggers.centre++ },
      hitRim: { trigger: () => void triggers.rim++ },
    },
    input: {
      onKeyDown: (fn: (k: KeyInfo) => void) => (downs.add(fn), () => downs.delete(fn)),
      onKeyUp: (fn: (k: KeyInfo) => void) => (ups.add(fn), () => ups.delete(fn)),
    },
    on: (name: string, fn: () => void) => ((handlers[name] ??= new Set()).add(fn), () => handlers[name]!.delete(fn)),
  } as unknown as GameEngine;

  const shell = {
    getState: () => ({ layout, theme: "night", phase: "play", paused: false }),
    setCombo: (n: number) => (combo = n),
    setScore: (n: number) => (score = n),
    setProgress: () => {},
    showJudgment: (j: Shown) => shown.push(j),
    markNote: (id: string | number, state: "hit" | "miss") => marks.set(id, state),
    hitFx: () => {},
    keyDown: () => {},
    keyUp: () => {},
    showResults: () => {},
  } as unknown as Shell;

  const play = createPlay(engine, shell);
  const emit = (name: string) => {
    for (const h of [...(handlers[name] ?? [])]) h();
  };
  const key = (code: string, songTime: number): KeyInfo => ({
    code,
    key: code.slice(3).toLowerCase(),
    repeat: false,
    timeStamp: 0,
    contextTime: 0,
    songTime,
  });

  const h = {
    play,
    shown,
    marks,
    triggers,
    get score() {
      return score;
    },
    get combo() {
      return combo;
    },
    /** the listener hears song time t (a frame): moves the clock and runs the per-frame judging */
    at(t: number) {
      now = t;
      play.tick();
    },
    /** key down at song time t (the song clock moves there first) */
    down(code: string, t: number) {
      now = Math.max(now, t);
      for (const fn of [...downs]) fn(key(code, t));
    },
    up(code: string, t: number) {
      now = Math.max(now, t);
      for (const fn of [...ups]) fn(key(code, t));
    },
    /** press and release */
    tap(code: string, t: number, hold = 0.05) {
      h.down(code, t);
      h.up(code, t + hold);
    },
    /** a frame every 16 ms from `from` to `to` */
    run(from: number, to: number) {
      for (let t = from; t <= to; t += 0.016) h.at(t);
      h.at(to);
    },
    setLayout(l: Layout) {
      layout = l;
    },
    setPhase(p: Phase) {
      phase = p;
    },
    start() {
      emit("start");
    },
    resume() {
      phase = "playing";
      emit("resume");
    },
    end() {
      phase = "ended";
      return play.finish();
    },
  };
  return h;
}
export type Harness = ReturnType<typeof makeHarness>;

export const drumNote = (id: string, time: number, type: "centre" | "rim", big = false): DrumNote => ({ id, time, type, ...(big ? { big } : {}) });
export const hwNote = (id: string, time: number, lane: number, duration?: number): HighwayNote => ({
  id,
  time,
  lane,
  ...(duration ? { duration } : {}),
});

/** the real song's two charts, derived the way the engine derives them (from the clip's own notes) */
export const realCharts = () => deriveCharts(new MidiClip(buildSong()).notes.value);
