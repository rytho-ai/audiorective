// Judging: key mapping, hit sounds, score and results. Feeds the shell; owns no clock of its own.
//
// Rules (the one place they are written; the README summarises them):
//  - A press is judged at its event.timeStamp: KeyInfo.songTime (heard axis) minus the audio calibration.
//    offset = pressSongTime - audioMs/1000 - note.time; |offset| <= 40 ms Perfect, <= 90 ms Good.
//  - Matching: a press is credited to the EARLIEST unjudged note of its lane (highway) or hit type (drum) whose Good
//    window contains the press. Not the nearest: in a dense passage (the drum rim burst at 23.5 to 23.875 s has notes
//    125 ms apart) windows overlap, and "nearest" gave a press more than about 62 ms off to the neighbouring note, so a
//    late press scored on the next note and left the one it meant as a Miss. A note stays matchable until its own
//    window ends, so the press that was meant for it always lands on it first.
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
//  - Only the active layout's chart is judged (the other layout's notes are not "being played"): they pass by
//    unjudged and are counted as `skipped`.
//  - Layout switch mid-song (an interactive switch, or set_view from an agent): a note is judged only if the layout
//    showing it was active before its window opened (note.time - GOOD_S). At the switch, every note whose window is
//    already open and not yet settled, on either layout, is dropped: neither judged nor counted (it goes to
//    `skipped`), and a hold in progress is closed without the +100 and without a Miss (its head keeps the score it
//    got). A big drum note waiting for its second key is dropped with it. Notes whose window opens after the
//    switch are judged normally on the new layout. Score, combo and everything already judged are untouched.
//    The switch is noticed once per frame (and on every key event), so the line falls on that frame's time.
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
  /** the layout the items were last settled for (the switch rule runs when it differs from the shell's) */
  let current: Layout = "drum";
  let s: PlayStats;
  const lat = { handlerMs: [] as number[], aheadMs: [] as number[], n: 0, lastTotal: NaN, meanTotal: NaN, lastHandler: NaN, lastAhead: NaN };

  function reset() {
    for (const l of ["drum", "highway"] as const) {
      for (const it of items[l]) {
        it.done = false;
        it.pending = undefined;
        it.holdKey = undefined;
      }
    }
    down.clear();
    current = shell.getState().layout;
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
    // the graph is `ahead` of what the listener hears; a voice with no `when` starts at currentTime (measured: within 0.05 ms)
    const aheadMs = (engine.ctx.currentTime - engine.time.heardAt(handlerStart)) * 1000;
    lat.handlerMs.push(handlerMs);
    lat.aheadMs.push(aheadMs);
    if (lat.handlerMs.length > 50) {
      lat.handlerMs.shift();
      lat.aheadMs.shift();
    }
    lat.n++;
    lat.lastHandler = handlerMs;
    lat.lastAhead = aheadMs;
    lat.lastTotal = handlerMs + aheadMs;
    lat.meanTotal = lat.handlerMs.reduce((a, b) => a + b, 0) / lat.handlerMs.length + lat.aheadMs.reduce((a, b) => a + b, 0) / lat.aheadMs.length;
  }

  // ---- layout switch ----------------------------------------------------------------------------------------------
  /** drop a note from judging without a verdict: it was in flight when the layout changed */
  function drop(it: Item) {
    it.done = true;
    it.pending = undefined;
    it.holdKey = undefined;
    s.skipped++;
  }
  /** run the switch rule once when the shell's layout differs from the one the items were settled for */
  function syncLayout() {
    const lay = layout();
    if (lay === current) return;
    const left = current;
    current = lay;
    if (engine.phase !== "playing" && engine.phase !== "paused") return;
    const ts = nowCorrected();
    // the layout being left: notes whose window is open or a hold in progress are not judged any more
    for (const it of items[left]) {
      if (it.done) continue;
      const n = it.note;
      if (it.holdKey || it.pending || ts >= n.time - GOOD_S) drop(it);
    }
    // the layout being shown: notes it had no chance to show before their window opened are not judged either
    for (const it of items[lay]) if (!it.done && ts > it.note.time - GOOD_S) drop(it);
  }

  // ---- key down ------------------------------------------------------------------------------------------------
  function onKeyDown(k: KeyInfo) {
    const handlerStart = performance.now();
    if (k.repeat) return;
    syncLayout();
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
      // 2. the earliest unjudged note of this type whose window holds the press (the list is in time order)
      let best: Item | null = null;
      let other = false;
      for (const it of list) {
        if (it.done || it.pending) continue;
        if (Math.abs(tc - it.note.time) > GOOD_S) continue;
        if ((it.note as DrumNote).type === drumType) best ??= it;
        else other = true;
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
        shell.showJudgment({ kind: "wrong", text: drumType === "rim" ? "Use F / J" : "Use D / K" });
      } else s.stray++;
      return;
    }

    // highway: the earliest unjudged note of this lane whose window holds the press
    let best: Item | null = null;
    for (const it of items.highway) {
      if (it.done || it.holdKey) continue;
      if ((it.note as HighwayNote).lane !== lane) continue;
      if (Math.abs(tc - it.note.time) > GOOD_S) continue;
      best = it;
      break;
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
    syncLayout();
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
    syncLayout();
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
    syncLayout();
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
    const f = (x: number) => (Number.isFinite(x) ? `${x.toFixed(1)} ms` : "none yet");
    const r = stats();
    const judged = r.perfect + r.good;
    return [
      {
        label: "Key to sound (est.)",
        value: lat.n
          ? `${f(lat.meanTotal)}(event→handler ${f(lat.handlerMs.reduce((a, b) => a + b, 0) / lat.handlerMs.length)} + graph ahead of heard ${f(lat.aheadMs.reduce((a, b) => a + b, 0) / lat.aheadMs.length)})`
          : "none yet",
      },
      { label: "Judging (perfect / good / miss)", value: `${r.perfect} / ${r.good} / ${r.miss}` },
      { label: "Offset mean · σ", value: judged ? `${f(r.meanMs)} · ${f(r.spreadMs)}` : "none yet" },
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
