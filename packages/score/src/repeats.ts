/**
 * Repeat marks to playback order: pure rules, no DOM and no imports.
 *
 * A score keeps its repeat structure as plain JSON marks attached to measures ({@link RepeatMarks}). `playbackOrder`
 * turns them into the list of written measures in the order they sound. The helpers map a position in that unrolled
 * playback back to the written score, and lay a part's notes out in playback order.
 *
 * Conventions (where practice varies):
 * - Repeats and voltas are taken on the first pass only. After a D.C. / D.S. jump they are not taken again, and a
 *   volta group plays only its last ending (set `repeatsAfterJump` to take them again).
 * - The jump (D.C./D.S.) is taken at the end of the measure that carries it, once, after that measure's own repeat.
 *   A plain jump plays on to the end of the piece. "al Fine" stops at the end of the Fine measure. "al Coda" jumps at
 *   the end of the To Coda measure to the Coda measure and plays on to the end. Fine and To Coda are ignored before the jump.
 * - An end repeat with no start repeat goes back to the start repeat before it; if there is none, to the measure after
 *   the previous end repeat (or the voltas group that ended there); if there is none, to the first measure.
 * - A section with voltas plays as many passes as its highest volta number (at least two); the end repeat's `times`
 *   is not used there. An end repeat on the last measure of the last volta is harmless.
 * - Nested repeats are not supported: the inner start repeat is ignored and `nested-repeat` is reported.
 *
 * Anything malformed is reported in `problems` and the broken part is ignored, so the order is always safe
 * (every index is in range, and it always ends).
 */

/** The jump instructions. Each is taken at the end of its measure. */
export type JumpKind = "dc" | "dcAlFine" | "dcAlCoda" | "ds" | "dsAlFine" | "dsAlCoda";

/** An ending bracket: the passes it plays on, over one or more measures starting at the measure that carries it. */
export type Volta = {
  /** Pass numbers the ending applies to, counted from 1: `[1]`, `[2]`, `[1, 2]`. */
  passes: number[];
  /** Measures the bracket spans, from the carrying measure. Default 1. */
  measures?: number;
};

/** The marks of one measure. Every field is optional; an empty object is the same as no entry. */
export type MeasureMarks = {
  /** A start-repeat bar at the left edge of this measure. */
  startRepeat?: boolean;
  /** An end-repeat bar at the right edge of this measure. `times` is the total number of plays, default 2. */
  endRepeat?: {
    /** The total number of plays; default 2. */
    times?: number;
  };
  /** An ending bracket that starts at this measure. */
  volta?: Volta;
  /** A Segno sign: the target of D.S. */
  segno?: boolean;
  /** A Coda sign: the target of "al Coda". */
  coda?: boolean;
  /** "Fine": where an "al Fine" jump stops (taken at the end of this measure). */
  fine?: boolean;
  /** "To Coda": where an "al Coda" jump leaves for the Coda (taken at the end of this measure). */
  toCoda?: boolean;
  /** A jump instruction written at the end of this measure. */
  jump?: JumpKind;
};

/** Marks by 0-based measure index. As JSON the keys are strings; both forms are read. */
export type RepeatMarks = Readonly<Record<number | string, MeasureMarks>>;

export type PlaybackOptions = {
  /** Take repeats and play every volta after a D.C. / D.S. jump. Default false: play straight, last ending only. */
  repeatsAfterJump?: boolean;
};

export type ProblemCode =
  | "bad-measure-count"
  | "bad-measure-key"
  | "measure-out-of-range"
  | "bad-repeat-count"
  | "nested-repeat"
  | "start-repeat-inside-volta"
  | "end-repeat-inside-volta"
  | "volta-bad-passes"
  | "volta-out-of-range"
  | "volta-overlap"
  | "volta-numbering-gap"
  | "volta-out-of-order"
  | "volta-no-end-repeat"
  | "unknown-jump"
  | "multiple-jumps"
  | "segno-missing"
  | "segno-duplicate"
  | "segno-after-jump"
  | "coda-missing"
  | "coda-duplicate"
  | "to-coda-missing"
  | "to-coda-duplicate"
  | "coda-before-to-coda"
  | "to-coda-before-target"
  | "fine-missing"
  | "fine-duplicate"
  | "fine-before-target"
  | "loop-cap";

/** Something wrong with a repeat structure. */
export type Problem = {
  /** The written measure it is about, counting from 0. */
  measure: number;
  /** A stable code an app can translate. */
  code: ProblemCode;
  /** An English sentence. */
  message: string;
};

export type PlaybackResult = {
  /** Written measure indexes in the order they play. */
  order: number[];
  problems: Problem[];
};

/** The most measures one playback can have; a longer one stops here and reports `loop-cap`. */
export const MAX_PLAYED_MEASURES = 100_000;

const JUMPS: readonly JumpKind[] = ["dc", "dcAlFine", "dcAlCoda", "ds", "dsAlFine", "dsAlCoda"];
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

type Group = { voltas: { from: number; to: number; passes: number[] }[]; end: number; passes: number };
type JumpPlan = { at: number; target: number; stopAt: number | null; toCodaAt: number | null; codaAt: number | null };

/** Which written measures play, in order, for these marks. Never throws; see the module notes for the rules. */
export function playbackOrder(measureCount: number, marks: RepeatMarks, options: PlaybackOptions = {}): PlaybackResult {
  const problems: Problem[] = [];
  const report = (measure: number, code: ProblemCode, message: string) => problems.push({ measure, code, message });
  if (!isInt(measureCount) || measureCount < 0) {
    report(-1, "bad-measure-count", `measure count ${String(measureCount)} is not a whole number >= 0`);
    return { order: [], problems };
  }
  const n = measureCount;

  // 1. Read the marks, keeping only well-keyed, in-range measures.
  const at = new Map<number, MeasureMarks>();
  for (const [key, value] of Object.entries(marks ?? {})) {
    const index = Number(key);
    if (key.trim() === "" || !isInt(index)) {
      report(-1, "bad-measure-key", `"${key}" is not a measure index`);
    } else if (index < 0 || index >= n) {
      report(index, "measure-out-of-range", `measure ${index} does not exist (${n} measures)`);
    } else if (value && typeof value === "object") at.set(index, value);
  }
  const indexes = [...at.keys()].sort((a, b) => a - b);

  // 2. Voltas: validate, drop overlaps, group the adjacent ones, drop broken groups.
  const raw: { from: number; to: number; passes: number[] }[] = [];
  for (const from of indexes) {
    const v = at.get(from)!.volta;
    if (!v) continue;
    const passes = Array.isArray(v.passes) ? [...new Set(v.passes)].sort((a, b) => a - b) : [];
    if (passes.length === 0 || !passes.every((p) => isInt(p) && p >= 1)) {
      report(from, "volta-bad-passes", "a volta needs a list of pass numbers, each a whole number >= 1");
      continue;
    }
    const length = v.measures ?? 1;
    if (!isInt(length) || length < 1 || from + length > n) {
      report(from, "volta-out-of-range", `a volta of ${String(length)} measures does not fit from measure ${from}`);
      continue;
    }
    raw.push({ from, to: from + length - 1, passes });
  }
  const voltas: typeof raw = [];
  for (const v of raw) {
    const prev = voltas[voltas.length - 1];
    if (prev && v.from <= prev.to) report(v.from, "volta-overlap", `this volta overlaps the one at measure ${prev.from}`);
    else voltas.push(v);
  }
  const inVolta = new Set<number>(); // measures a volta covers, except its last (an end repeat there is an error)
  const startsInVolta = new Set<number>();
  for (const v of voltas) {
    for (let m = v.from; m <= v.to; m++) {
      startsInVolta.add(m);
      if (m < v.to) inVolta.add(m);
    }
  }

  // 3. End repeats.
  const ends = new Map<number, number>(); // measure -> times
  for (const m of indexes) {
    const e = at.get(m)!.endRepeat;
    if (!e) continue;
    if (inVolta.has(m)) {
      report(m, "end-repeat-inside-volta", "an end repeat inside a volta must sit on its last measure; ignored");
      continue;
    }
    let times = e.times ?? 2;
    if (!isInt(times) || times < 1) {
      report(m, "bad-repeat-count", `an end repeat plays a whole number of times >= 1, not ${String(e.times)}; using 2`);
      times = 2;
    }
    ends.set(m, times);
  }

  const groups: Group[] = [];
  let cur: { voltas: typeof raw; numbers: Set<number> } | null = null;
  const closeGroup = () => {
    if (!cur) return;
    const first = cur.voltas[0].from;
    const max = Math.max(...cur.numbers);
    let ok = true;
    let floor = 0;
    for (const v of cur.voltas) {
      if (v.passes[0] <= floor) {
        report(v.from, "volta-out-of-order", "volta numbers must rise from one ending to the next");
        ok = false;
        break;
      }
      floor = v.passes[v.passes.length - 1];
    }
    for (let p = 1; p <= max; p++) {
      if (!cur.numbers.has(p)) {
        report(first, "volta-numbering-gap", `the endings skip pass ${p}`);
        ok = false;
        break;
      }
    }
    for (const v of cur.voltas) {
      const needsEnd = cur.voltas.length === 1 || v.passes[v.passes.length - 1] !== max;
      if (needsEnd && !ends.has(v.to)) {
        report(v.from, "volta-no-end-repeat", `the volta ending at measure ${v.to} needs an end repeat there`);
        ok = false;
      }
    }
    if (ok) groups.push({ voltas: cur.voltas, end: cur.voltas[cur.voltas.length - 1].to, passes: Math.max(max, 2) });
    cur = null;
  };
  for (const v of voltas) {
    const last = cur?.voltas[cur.voltas.length - 1];
    if (cur && last && v.from === last.to + 1 && !v.passes.some((p) => cur!.numbers.has(p))) {
      cur.voltas.push(v);
      v.passes.forEach((p) => cur!.numbers.add(p));
    } else {
      closeGroup();
      cur = { voltas: [v], numbers: new Set(v.passes) };
    }
  }
  closeGroup();
  const voltaAt = new Map<number, { group: Group; passes: number[]; to: number }>();
  for (const g of groups) for (const v of g.voltas) for (let m = v.from; m <= v.to; m++) voltaAt.set(m, { group: g, passes: v.passes, to: v.to });

  // 4. Start repeats, and the nesting rule.
  const starts = new Set<number>();
  let open = -1;
  for (const m of indexes) {
    if (at.get(m)!.startRepeat) {
      if (startsInVolta.has(m)) report(m, "start-repeat-inside-volta", "a start repeat cannot sit inside a volta; ignored");
      else if (open >= 0) report(m, "nested-repeat", `nested repeats are not supported (inside the one opened at measure ${open}); ignored`);
      else {
        starts.add(m);
        open = m;
      }
    }
    if (ends.has(m)) open = -1;
  }

  // 5. Jump marks.
  const where = (pick: (k: MeasureMarks) => boolean | undefined) => indexes.filter((m) => pick(at.get(m)!));
  const segnos = where((k) => k.segno);
  const codas = where((k) => k.coda);
  const fines = where((k) => k.fine);
  const toCodas = where((k) => k.toCoda);
  segnos.slice(1).forEach((m) => report(m, "segno-duplicate", "a second Segno"));
  codas.slice(1).forEach((m) => report(m, "coda-duplicate", "a second Coda"));
  fines.slice(1).forEach((m) => report(m, "fine-duplicate", "a second Fine"));
  toCodas.slice(1).forEach((m) => report(m, "to-coda-duplicate", "a second To Coda"));
  const jumps = indexes.filter((m) => at.get(m)!.jump !== undefined);
  jumps
    .slice(1)
    .forEach((m) => report(m, "multiple-jumps", `only one D.C./D.S. is supported (the first is at measure ${jumps[0]}); all jumps ignored`));
  let jump: JumpPlan | null = null;
  const plan = jumps.length === 1 ? at.get(jumps[0])!.jump : undefined;
  if (jumps.length === 1 && !JUMPS.includes(plan!)) report(jumps[0], "unknown-jump", `unknown jump "${String(plan)}"`);
  else if (jumps.length === 1) jump = planJump(jumps[0], plan!);

  function planJump(from: number, kind: JumpKind): JumpPlan | null {
    let ok = true;
    const bad = (code: ProblemCode, message: string) => {
      report(from, code, message);
      ok = false;
    };
    const segno = kind.startsWith("ds");
    let target = 0;
    if (segno) {
      if (segnos.length === 0) bad("segno-missing", "D.S. needs a Segno");
      else if (segnos.length > 1)
        ok = false; // reported as duplicate
      else if (segnos[0] > from) bad("segno-after-jump", "the Segno must not come after the D.S.");
      else target = segnos[0];
    }
    let stopAt: number | null = null;
    if (kind.endsWith("AlFine")) {
      if (fines.length === 0) bad("fine-missing", "an al Fine jump needs a Fine");
      else if (fines.length > 1) ok = false;
      else if (fines[0] < target) bad("fine-before-target", "the Fine comes before where the jump lands");
      else stopAt = fines[0];
    }
    let toCodaAt: number | null = null;
    let codaAt: number | null = null;
    if (kind.endsWith("AlCoda")) {
      if (toCodas.length === 0) bad("to-coda-missing", "an al Coda jump needs a To Coda");
      if (codas.length === 0) bad("coda-missing", "an al Coda jump needs a Coda");
      if (toCodas.length > 1 || codas.length > 1) ok = false;
      if (toCodas.length === 1 && codas.length === 1) {
        if (codas[0] <= toCodas[0]) bad("coda-before-to-coda", "the Coda must come after the To Coda");
        else if (toCodas[0] < target) bad("to-coda-before-target", "the To Coda comes before where the jump lands");
        else {
          toCodaAt = toCodas[0];
          codaAt = codas[0];
        }
      }
    }
    return ok ? { at: from, target, stopAt, toCodaAt, codaAt } : null;
  }

  // 6. Walk.
  const order: number[] = [];
  const repeatsAfterJump = options.repeatsAfterJump === true;
  let repeats = true;
  let jumped = false;
  let i = 0;
  let pass = 1;
  let sectionStart = 0;
  let guard = 0;
  while (i < n) {
    if (order.length >= MAX_PLAYED_MEASURES || ++guard > MAX_PLAYED_MEASURES * 4) {
      report(i, "loop-cap", `playback stopped after ${MAX_PLAYED_MEASURES} measures`);
      break;
    }
    const volta = voltaAt.get(i);
    if (volta && !volta.passes.includes(repeats ? pass : volta.group.passes)) {
      if (volta.to === volta.group.end && repeats) {
        sectionStart = volta.to + 1;
        pass = 1;
      }
      i = volta.to + 1;
      continue;
    }
    if (repeats && starts.has(i)) sectionStart = i;
    order.push(i);

    if (repeats) {
      if (volta && volta.to === i) {
        if (ends.has(i) && pass < volta.group.passes) {
          pass++;
          i = sectionStart;
          continue;
        }
        if (i === volta.group.end) {
          sectionStart = i + 1;
          pass = 1;
        }
      } else if (ends.has(i)) {
        if (pass < ends.get(i)!) {
          pass++;
          i = sectionStart;
          continue;
        }
        sectionStart = i + 1;
        pass = 1;
      }
    }

    if (jump && !jumped && i === jump.at) {
      jumped = true;
      repeats = repeatsAfterJump;
      pass = 1;
      sectionStart = jump.target;
      i = jump.target;
      continue;
    }
    if (jump && jumped) {
      if (jump.stopAt === i) break;
      if (jump.toCodaAt === i) {
        i = jump.codaAt!;
        continue;
      }
    }
    i++;
  }
  problems.sort((a, b) => a.measure - b.measure || a.code.localeCompare(b.code));
  return { order, problems };
}

/** Where a beat of the unrolled playback sits in the written score. */
export type WrittenPosition = {
  /** Position in the order (which played measure). */
  slot: number;
  /** The written measure index that plays there. */
  measure: number;
  /** Beats into that measure. */
  offset: number;
  /** The same place as an absolute beat of the written score. */
  writtenBeat: number;
};

/** Beats where each measure starts and ends: fixed length, or the given start beats (the last measure keeps `beatsPerMeasure`). */
function measureSpan(measure: number, beatsPerMeasure: number, measureStarts?: readonly number[]): [number, number] {
  if (!measureStarts) return [measure * beatsPerMeasure, (measure + 1) * beatsPerMeasure];
  const start = measureStarts[measure];
  return [start, measure + 1 < measureStarts.length ? measureStarts[measure + 1] : start + beatsPerMeasure];
}

/**
 * Map a beat of the unrolled playback to the written score. `measureStarts[i]` is the start beat of written measure i
 * (omit it for a fixed `beatsPerMeasure`). Returns null before the start, at or past the end, or for a measure that
 * has no known length.
 */
export function playedToWritten(
  order: readonly number[],
  playedBeat: number,
  beatsPerMeasure: number,
  measureStarts?: readonly number[],
): WrittenPosition | null {
  if (!(playedBeat >= 0)) return null;
  let played = 0;
  for (let slot = 0; slot < order.length; slot++) {
    const [from, to] = measureSpan(order[slot], beatsPerMeasure, measureStarts);
    if (!(to > from)) return null;
    if (playedBeat < played + (to - from)) {
      const offset = playedBeat - played;
      return { slot, measure: order[slot], offset, writtenBeat: from + offset };
    }
    played += to - from;
  }
  return null;
}

/**
 * Lay a part's notes out in playback order. A note belongs to the measure it starts in. Notes in measures that never
 * play are dropped, a measure played twice gives its notes twice, and the rest of each note is kept as it was. A note
 * that would run on across a jump is cut at the end of its measure; a note that runs into a measure that plays next
 * in the written order keeps its length. The result is in playback order. `start` and `duration` are in beats.
 */
export function unrollNotes<N extends { start: number; duration: number }>(
  notes: readonly N[],
  order: readonly number[],
  beatsPerMeasure: number,
  measureStarts?: readonly number[],
): N[] {
  const byMeasure = new Map<number, N[]>();
  const measureOf = (beat: number) => {
    if (!measureStarts) return Math.floor((beat + 1e-9) / beatsPerMeasure);
    let lo = 0;
    let hi = measureStarts.length - 1;
    if (!(beat + 1e-9 >= measureStarts[0])) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (measureStarts[mid] <= beat + 1e-9) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  for (const note of notes) {
    const m = measureOf(note.start);
    if (m < 0) continue;
    const list = byMeasure.get(m);
    if (list) list.push(note);
    else byMeasure.set(m, [note]);
  }
  // Played start of each slot, and where the run of measures that follow in written order ends (in written beats).
  const playedStart: number[] = [];
  let played = 0;
  for (const m of order) {
    playedStart.push(played);
    const [from, to] = measureSpan(m, beatsPerMeasure, measureStarts);
    played += to - from;
  }
  const runEnd: number[] = new Array(order.length);
  for (let slot = order.length - 1; slot >= 0; slot--) {
    const m = order[slot];
    const end = measureSpan(m, beatsPerMeasure, measureStarts)[1];
    runEnd[slot] = slot + 1 < order.length && order[slot + 1] === m + 1 ? runEnd[slot + 1] : end;
  }
  const out: N[] = [];
  order.forEach((m, slot) => {
    const from = measureSpan(m, beatsPerMeasure, measureStarts)[0];
    for (const note of byMeasure.get(m) ?? []) {
      const local = note.start - from;
      out.push({ ...note, start: playedStart[slot] + local, duration: Math.min(note.duration, runEnd[slot] - note.start) });
    }
  });
  return out;
}
