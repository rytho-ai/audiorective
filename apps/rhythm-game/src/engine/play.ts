// P2: key mapping, judging, hit sounds, score and results. Feeds the shell; owns no clock of its own.
//
// Rules (also written in apps/rhythm-game/SHELL.md-style comments here, the only place they live):
//  - A press is judged at its event.timeStamp: KeyInfo.songTime (heard axis) minus the audio calibration.
//    offset = pressSongTime - audioMs/1000 - note.time; |offset| <= 40 ms Perfect, <= 90 ms Good.
//  - The note judged is the nearest unjudged note of that lane (highway) or hit type (drum) inside the Good window.
//    A press with no note in reach is a stray: it plays its sound, lights the key, and costs nothing.
//    A drum press of the wrong type while the other type is in reach shows "wrong" and costs nothing either.
//  - A note not hit by 90 ms + 50 ms of grace after its time is a Miss (the grace lets a key event that was
//    queued behind a long frame still arrive before the verdict).
//  - Big drum notes want both keys of the type (F+J or D+K) within BIG_PAIR_S of each other: judged by the mean
//    of the two press times. One key alone, once the pairing window ran out, scores a Good at that key's offset
//    (no Perfect without both keys), and does not get the big-note bonus.
//  - A hold is judged at its head by the same windows. It must stay down until the tail: a release at or after
//    tail - 90 ms completes it (+HOLD_BONUS); an earlier release drops it: markNote(id, "miss"), one Miss, combo 0.
//    A key that is still down at the tail completes it. Releases while paused are ignored; a hold whose key was
//    let go during the pause is dropped on resume.
//  - Only the active layout's chart is judged (the other layout's notes are not "being played"). A layout switch
//    mid-song therefore judges drum notes before the switch and highway notes after it.
//  - Score: Perfect 300, Good 100, x2 on a big note judged with both keys, +100 per completed hold.
import type { DrumNote, HighwayNote, Layout, Shell } from "../shell";
import type { GameEngine, KeyInfo } from "./engine";
import { SONG_SECONDS } from "./song";

export const PERFECT_S = 0.04;
export const GOOD_S = 0.09;
export const MISS_GRACE_S = 0.05;
/** both keys of a big note must go down within this of each other (about the spread of a two-finger press) */
export const BIG_PAIR_S = 0.06;
export const HOLD_TOLERANCE_S = GOOD_S;
export const POINTS = { perfect: 300, good: 100, hold: 100 } as const;

const DRUM_KEYS: Record<string, "centre" | "rim"> = { KeyD: "rim", KeyK: "rim", KeyF: "centre", KeyJ: "centre" };
const HIGHWAY_KEYS: Record<string, number> = { KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3, KeyL: 4 };
const letter = (code: string) => code.slice(3);

type Grade = "perfect" | "good";
type Item = {
  note: DrumNote | HighwayNote;
  done: boolean;
  /** drum big note: the first key of the pair, waiting for the second */
  pending?: { key: string; t: number };
  /** highway hold: the key that is holding it */
  holdKey?: string;
};

export type PlayStats = {
  perfect: number;
  good: number;
  miss: number;
  wrong: number;
  stray: number;
  combo: number;
  maxCombo: number;
  score: number;
  offsetsMs: number[];
  meanMs: number;
  spreadMs: number;
  holdsDropped: number;
  holdsCompleted: number;
  bigPaired: number;
  bigLone: number;
  /** notes of the layout that was not active when they passed */
  skipped: number;
};

export function createPlay(engine: GameEngine, shell: Shell) {
  const items: Record<Layout, Item[]> = {
    drum: engine.charts.drum.map((note) => ({ note, done: false })),
    highway: engine.charts.highway.map((note) => ({ note, done: false })),
  };
  const down = new Set<string>();
  let s: PlayStats;
  const lat = { handlerMs: [] as number[], aheadMs: [] as number[], n: 0, lastTotal: NaN, meanTotal: NaN, lastHandler: NaN, lastAhead: NaN };

  function reset() {
    for (const l of ["drum", "highway"] as const) for (const it of items[l]) ((it.done = false), (it.pending = undefined), (it.holdKey = undefined));
    down.clear();
    s = {
      perfect: 0,
      good: 0,
      miss: 0,
      wrong: 0,
      stray: 0,
      combo: 0,
      maxCombo: 0,
      score: 0,
      offsetsMs: [],
      meanMs: NaN,
      spreadMs: NaN,
      holdsDropped: 0,
      holdsCompleted: 0,
      bigPaired: 0,
      bigLone: 0,
      skipped: 0,
    };
    shell.setCombo(0);
    shell.setScore(0);
  }
  reset();

  const layout = () => shell.getState().layout;
  const cal = () => engine.offsets.audioMs / 1000;
  /** corrected "now" on the song axis: where the player's presses land for the position the listener hears */
  const nowCorrected = () => engine.heardSongTime() - cal();

  function stats(): PlayStats {
    const o = s.offsetsMs;
    const mean = o.length ? o.reduce((a, b) => a + b, 0) / o.length : NaN;
    const sd = o.length ? Math.sqrt(o.reduce((a, b) => a + (b - mean) ** 2, 0) / o.length) : NaN;
    return { ...s, meanMs: mean, spreadMs: sd, offsetsMs: [...o] };
  }

  function gradeOf(offsetS: number): Grade | null {
    const a = Math.abs(offsetS);
    return a <= PERFECT_S ? "perfect" : a <= GOOD_S ? "good" : null;
  }

  function bump(n: number) {
    s.combo = n;
    s.maxCombo = Math.max(s.maxCombo, n);
    shell.setCombo(n);
  }
  function addScore(n: number) {
    s.score += n;
    shell.setScore(Math.min(999999, s.score));
  }

  /** a note was hit: count it, show it, mark it, feed the combo */
  function hit(it: Item, grade: Grade, offsetS: number, fx: number | "centre" | "rim", big: boolean, keepsBody = false) {
    s[grade]++;
    s.offsetsMs.push(offsetS * 1000);
    bump(s.combo + 1);
    addScore(POINTS[grade] * (big && grade === "perfect" ? 2 : 1));
    shell.showJudgment({ kind: grade, offsetMs: offsetS * 1000 });
    shell.markNote(it.note.id, "hit");
    shell.hitFx(fx, { kind: grade, big });
    if (!keepsBody) it.done = true;
  }
  function miss(it: Item) {
    it.done = true;
    s.miss++;
    bump(0);
    shell.showJudgment({ kind: "miss" });
    shell.markNote(it.note.id, "miss");
  }

  // ---- sound: the first thing a press does --------------------------------------------------------------------
  function sound(kind: "centre" | "rim") {
    (kind === "centre" ? engine.hitSamplers.hitCentre : engine.hitSamplers.hitRim).trigger({ velocity: 1 }); // no `when`: now
  }
  function noteLatency(k: KeyInfo, handlerStart: number) {
    const handlerMs = handlerStart - k.timeStamp;
    // the graph is `ahead` of what the listener hears; the voice starts at the next render quantum
    const aheadMs = (engine.ctx.currentTime - engine.heardContextTime(handlerStart)) * 1000;
    const quantumMs = (128 / engine.ctx.sampleRate) * 1000;
    lat.handlerMs.push(handlerMs);
    lat.aheadMs.push(aheadMs);
    if (lat.handlerMs.length > 50) (lat.handlerMs.shift(), lat.aheadMs.shift());
    lat.n++;
    lat.lastHandler = handlerMs;
    lat.lastAhead = aheadMs;
    lat.lastTotal = handlerMs + aheadMs + quantumMs;
    lat.meanTotal =
      lat.handlerMs.reduce((a, b) => a + b, 0) / lat.handlerMs.length + lat.aheadMs.reduce((a, b) => a + b, 0) / lat.aheadMs.length + quantumMs;
  }

  // ---- key down ------------------------------------------------------------------------------------------------
  function onKeyDown(k: KeyInfo) {
    const handlerStart = performance.now();
    if (k.repeat) return;
    const lay = layout();
    const L = letter(k.code);
    const drumType = DRUM_KEYS[k.code];
    const lane = HIGHWAY_KEYS[k.code];
    if (lay === "drum" ? drumType === undefined : lane === undefined) return;
    const kind: "centre" | "rim" = lay === "drum" ? drumType : lane === 0 || lane === 4 ? "rim" : "centre";
    sound(kind); // before any bookkeeping
    noteLatency(k, handlerStart);
    down.add(L);
    const tc = k.songTime - cal();

    if (lay === "drum") {
      const list = items.drum;
      // 1. the second key of a big note
      const waiting = list.find(
        (it) =>
          !it.done && it.pending && (it.note as DrumNote).type === drumType && it.pending.key !== L && Math.abs(tc - it.pending.t) <= BIG_PAIR_S,
      );
      if (waiting) {
        const mean = (tc + waiting.pending!.t) / 2;
        const off = mean - waiting.note.time;
        const g = gradeOf(off) ?? "good"; // both presses were in reach; the mean cannot land far outside
        s.bigPaired++;
        shell.keyDown(L, { big: true });
        hit(waiting, g, off, drumType, true);
        return;
      }
      // 2. nearest unjudged note of this type in reach
      let best: Item | null = null;
      let other = false;
      for (const it of list) {
        if (it.done || it.pending) continue;
        const d = Math.abs(tc - it.note.time);
        if (d > GOOD_S) continue;
        if ((it.note as DrumNote).type === drumType) {
          if (!best || d < Math.abs(tc - best.note.time)) best = it;
        } else other = true;
      }
      if (best) {
        const dn = best.note as DrumNote;
        if (dn.big) {
          best.pending = { key: L, t: tc };
          shell.keyDown(L, { big: true });
        } else {
          shell.keyDown(L);
          hit(best, gradeOf(tc - dn.time)!, tc - dn.time, drumType, false);
        }
        return;
      }
      shell.keyDown(L);
      if (other) {
        s.wrong++;
        shell.showJudgment({ kind: "wrong", text: drumType === "rim" ? "要用 F / J" : "要用 D / K" });
      } else s.stray++;
      return;
    }

    // highway
    let best: Item | null = null;
    for (const it of items.highway) {
      if (it.done || it.holdKey) continue;
      if ((it.note as HighwayNote).lane !== lane) continue;
      const d = Math.abs(tc - it.note.time);
      if (d > GOOD_S) continue;
      if (!best || d < Math.abs(tc - best.note.time)) best = it;
    }
    shell.keyDown(L);
    if (!best) {
      s.stray++;
      return;
    }
    const off = tc - best.note.time;
    const isHold = ((best.note as HighwayNote).duration ?? 0) > 0;
    if (isHold) best.holdKey = L;
    hit(best, gradeOf(off)!, off, lane, false, isHold);
  }

  // ---- key up --------------------------------------------------------------------------------------------------
  function dropHold(it: Item) {
    it.done = true;
    it.holdKey = undefined;
    s.holdsDropped++;
    s.miss++;
    bump(0);
    shell.showJudgment({ kind: "miss" });
    shell.markNote(it.note.id, "miss");
  }
  function completeHold(it: Item) {
    it.done = true;
    it.holdKey = undefined;
    s.holdsCompleted++;
    addScore(POINTS.hold);
  }
  function onKeyUp(k: KeyInfo) {
    const L = letter(k.code);
    down.delete(L);
    shell.keyUp(L);
    if (engine.phase !== "playing") return; // a release during a pause is not a release of the hold
    if (layout() !== "highway") return;
    const tc = k.songTime - cal();
    for (const it of items.highway) {
      if (it.done || it.holdKey !== L) continue;
      const tail = it.note.time + ((it.note as HighwayNote).duration ?? 0);
      if (tc >= tail - HOLD_TOLERANCE_S) completeHold(it);
      else dropHold(it);
    }
  }

  // ---- once per frame: verdicts for notes nobody pressed, pairing windows, finished holds -----------------------
  function tick() {
    if (engine.phase !== "playing") return;
    const now = nowCorrected();
    const lay = layout();
    // notes of the layout nobody is playing pass by without a verdict
    const away = lay === "drum" ? "highway" : "drum";
    for (const it of items[away]) {
      if (it.done) continue;
      if (now > it.note.time + ((it.note as HighwayNote).duration ?? 0) + GOOD_S + MISS_GRACE_S) {
        it.done = true;
        it.pending = undefined;
        it.holdKey = undefined;
        s.skipped++;
      }
    }
    for (const it of items[lay]) {
      if (it.done) continue;
      const n = it.note;
      if (it.pending && !it.holdKey) {
        if (now > it.pending.t + BIG_PAIR_S + 0.02) {
          // the second key never came: one key alone is a Good at that key's offset
          const off = it.pending.t - n.time;
          s.bigLone++;
          hit(it, "good", off, (n as DrumNote).type, false);
        }
        continue;
      }
      if (it.holdKey) {
        if (now >= n.time + ((n as HighwayNote).duration ?? 0)) {
          if (down.has(it.holdKey)) completeHold(it);
          else dropHold(it);
        }
        continue;
      }
      if (now > n.time + GOOD_S + MISS_GRACE_S) miss(it);
    }
  }

  // ---- play control ---------------------------------------------------------------------------------------------
  engine.on("start", reset);
  engine.on("resume", () => {
    // a key let go during the pause never reached the hold: drop it now
    for (const it of items[layout()]) if (!it.done && it.holdKey && !down.has(it.holdKey)) dropHold(it);
  });
  engine.input.onKeyDown(onKeyDown);
  engine.input.onKeyUp(onKeyUp);

  /** the end of the song: settle everything still open on the active layout and show the results */
  function finish() {
    for (const it of items[layout()]) {
      if (it.done) continue;
      if (it.holdKey) completeHold(it);
      else if (it.pending) hit(it, "good", it.pending.t - it.note.time, (it.note as DrumNote).type, false);
      else miss(it);
    }
    const r = stats();
    shell.setProgress(Math.min(1, engine.heardSongTime() / SONG_SECONDS));
    shell.showResults({
      perfect: r.perfect,
      good: r.good,
      miss: r.miss,
      maxCombo: r.maxCombo,
      offsetsMs: r.offsetsMs,
      score: Math.min(999999, r.score),
    });
    return r;
  }
  engine.on("ended", finish);

  function readoutRows() {
    const f = (x: number) => (Number.isFinite(x) ? `${x.toFixed(1)} ms` : "尚無");
    const r = stats();
    const judged = r.perfect + r.good;
    return [
      {
        label: "按鍵→出聲（估）",
        value: lat.n
          ? `${f(lat.meanTotal)}（事件→處理 ${f(lat.handlerMs.reduce((a, b) => a + b, 0) / lat.handlerMs.length)} + 領先聽到 ${f(lat.aheadMs.reduce((a, b) => a + b, 0) / lat.aheadMs.length)} + 一個 render 區塊）`
          : "尚無",
      },
      { label: "判定（完美／好／漏）", value: `${r.perfect} / ${r.good} / ${r.miss}` },
      { label: "偏差 平均 · σ", value: judged ? `${f(r.meanMs)} · ${f(r.spreadMs)}` : "尚無" },
    ];
  }

  return {
    stats,
    tick,
    reset,
    finish,
    readoutRows,
    latency: () => ({ ...lat, handlerMs: [...lat.handlerMs], aheadMs: [...lat.aheadMs] }),
    down,
    items,
  };
}
export type Play = ReturnType<typeof createPlay>;
