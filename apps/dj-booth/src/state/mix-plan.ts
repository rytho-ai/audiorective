// state/mix-plan.ts: a mix written down in advance, and what will happen when it is played. Pure: it reads a snapshot of the booth and
// touches nothing. state/mix.ts performs the plan.
//
// `at` is a time in the clock deck's own track (the deck that plays when the plan is handed over), so "when the hook ends" is one number.
import { barPhase, type BeatGrid } from "../engine/grid";
import { crossfadeGains, type XfCurve } from "../engine/crossfader";
import { FIGURE_NAMES, REACH, type FigureName } from "../engine/scratch";

export type DeckId = "A" | "B";
export const MIX_ACTS = ["play", "pause", "jump", "loop", "loop_off", "set", "echo", "echo_off", "scratch", "backspin", "brake"] as const;
export type MixAct = (typeof MIX_ACTS)[number];
export const ECHO_BEATS = [0.25, 0.5, 1, 2, 4] as const;
export const SCRATCH_STEPS = [0.5, 1, 2] as const;
/** the controls a plan can move, with their range: EQ and trim in dB, filter -1..1, crossfader 0 (A) .. 1 (B) */
export const MIX_CONTROLS = {
  low: [-26, 6],
  mid: [-26, 6],
  high: [-26, 6],
  filter: [-1, 1],
  trim: [-12, 12],
  crossfader: [0, 1],
} as const;
export type MixControl = keyof typeof MIX_CONTROLS;

export interface MixMove {
  /** when, in seconds of the clock deck's track; may lie past its end */
  at: number;
  do: MixAct;
  /** the thought behind the move, shown on screen as it comes up */
  why: string;
  /** every act needs it except `set crossfader` */
  deck?: DeckId;
  /** play, loop, scratch: seconds in that deck's track */
  from?: number;
  /** loop: end, seconds in that deck's track */
  end?: number;
  /** set: which control */
  control?: MixControl;
  /** set: the value to reach; jump: seconds in that deck's track */
  to?: number;
  /** set: beats of the clock deck the change takes; 0 = at once */
  over?: number;
  /** echo: time in beats; backspin, brake: beats until the record stands still */
  beats?: number;
  /** echo: amount 0..1 */
  wet?: number;
  /** scratch: one figure per step */
  phrase?: FigureName[];
  /** scratch: beats per figure, 1 when left out */
  step?: number;
  /** scratch: seconds of sound one stroke moves over */
  reach?: number;
}
/** what each act takes besides at, do, why and deck */
const TAKES: Record<MixAct, readonly (keyof MixMove)[]> = {
  play: ["from"],
  pause: [],
  jump: ["to"],
  loop: ["from", "end"],
  loop_off: [],
  set: ["control", "to", "over"],
  echo: ["beats", "wet"],
  echo_off: [],
  scratch: ["from", "phrase", "step", "reach"],
  backspin: ["beats"],
  brake: ["beats"],
};
/** a hand is on the record for some time */
export const isGesture = (m: MixMove) => m.do === "scratch" || m.do === "backspin" || m.do === "brake";
/** the beats of the clock deck a gesture lasts */
export const gestureBeats = (m: MixMove) => (m.do === "scratch" ? m.phrase!.length * (m.step ?? 1) : (m.beats ?? 2));
/** moves that change where a deck is */
export const isTransport = (m: MixMove) => m.do !== "set" && m.do !== "echo" && m.do !== "echo_off";

/** What the check reads of one deck. */
export interface DeckView {
  id: DeckId;
  playing: boolean;
  position: number;
  duration: number;
  /** playback rate now (paused: the rate it will start at) */
  rate: number;
  grid: BeatGrid | null;
  loop: { start: number; end: number } | null;
}
export interface BoothView {
  A: DeckView;
  B: DeckView;
  crossfader: number;
  curve: XfCurve;
}

/** Where a `play` or `jump` puts a deck against the bars the listener hears at that moment. */
export interface Landing {
  at: number;
  deck: DeckId;
  /** beat of the bar the listener is on, 1 = the downbeat; null without a grid */
  heardBeat: number | null;
  /** beat of the bar this deck starts on */
  itsBeat: number | null;
  /** 0 = the bars line up; +1 = this deck is a beat ahead */
  offByBeats: number | null;
}
/** When the hand lets go of a record, in the clock deck's time. */
export interface HandSpan {
  do: MixAct;
  deck: DeckId;
  at: number;
  until: number;
}
export type PlanCheck = { problem: string } | { problem: null; lands: Landing[]; hands: HandSpan[]; warnings: string[] };

/** a move this close cannot be made on time any more */
const SOONEST = 0.4;
/** how far past the end of the clock deck's track a plan may reach */
const PAST_END = 300;
/** two moments this close are one */
export const TOGETHER = 0.005;
/** a deck under this crossfader gain is as good as silent */
const UNHEARD = 0.05;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const at2 = (v: number) => v.toFixed(2);
const mod = (a: number, n: number) => ((a % n) + n) % n;
const wrap = (d: number, size: number) => mod(d + size / 2, size) - size / 2;
/** beat of the bar as a person counts it, 1 = the downbeat; a hair before the bar line reads as 1, not 5 */
const count = (phase: number, beatsPerBar: number) => +((Math.round(phase * 100) / 100) % beatsPerBar).toFixed(2) + 1;

/** Is the move well formed on its own? The text says what is missing and what is allowed. */
function malformed(m: MixMove): string | null {
  if (!num(m.at)) return '"at" (seconds in the clock deck\'s track) is needed';
  if (typeof m.do !== "string" || !MIX_ACTS.includes(m.do)) return `"do" must be one of ${MIX_ACTS.join(", ")}`;
  if (typeof m.why !== "string" || !m.why.trim()) return '"why" is needed: your thought behind the move';
  const takes = TAKES[m.do];
  const extra = Object.keys(m).find((k) => !["at", "do", "why", "deck", ...takes].includes(k));
  if (extra) return `"${extra}" is not used by ${m.do}, which takes ${takes.length ? takes.map((k) => `"${k}"`).join(", ") : "nothing more"}`;
  if (m.do === "set") {
    const range = typeof m.control === "string" && Object.hasOwn(MIX_CONTROLS, m.control) ? MIX_CONTROLS[m.control] : null;
    if (!range) return `"control" must be one of ${Object.keys(MIX_CONTROLS).join(", ")}`;
    if (!num(m.to) || m.to < range[0] || m.to > range[1]) return `"to" for ${m.control} must be ${range[0]}..${range[1]}`;
    if (m.over !== undefined && !(num(m.over) && m.over >= 0 && m.over <= 256)) return '"over" is a number of beats, 0..256';
  }
  if (!(m.do === "set" && m.control === "crossfader") && m.deck !== "A" && m.deck !== "B") return '"deck" must be "A" or "B"';
  if (m.do === "play" && !num(m.from)) return '"from" (seconds in that deck\'s track) is needed';
  if (m.do === "jump" && !num(m.to)) return '"to" (seconds in that deck\'s track) is needed';
  if (m.do === "loop" && !(num(m.from) && num(m.end) && m.from >= 0 && m.end - m.from >= 0.05))
    return '"from" and "end" (seconds in that deck\'s track, "end" after "from") are needed';
  if (m.do === "echo") {
    if (m.beats !== undefined && !(ECHO_BEATS as readonly number[]).includes(m.beats)) return `"beats" must be one of ${ECHO_BEATS.join(", ")}`;
    if (m.wet !== undefined && !(num(m.wet) && m.wet >= 0 && m.wet <= 1)) return '"wet" must be 0..1';
  }
  if (m.do === "scratch") {
    if (!Array.isArray(m.phrase) || !m.phrase.length || m.phrase.length > 32 || m.phrase.some((f) => !FIGURE_NAMES.includes(f)))
      return `"phrase" must be a list of 1 to 32 of ${FIGURE_NAMES.join(", ")}`;
    if (m.step !== undefined && !(SCRATCH_STEPS as readonly number[]).includes(m.step)) return `"step" must be one of ${SCRATCH_STEPS.join(", ")}`;
    if (m.reach !== undefined && !(num(m.reach) && m.reach >= 0.05 && m.reach <= 0.6))
      return `"reach" must be 0.05..0.6 seconds of sound (${REACH} when left out)`;
    if (m.from !== undefined && !num(m.from)) return '"from" must be seconds in that deck\'s track';
  }
  if ((m.do === "backspin" || m.do === "brake") && m.beats !== undefined && !(num(m.beats) && m.beats >= 0.5 && m.beats <= 8))
    return '"beats" must be 0.5..8, the time until the record stands still';
  return null;
}

/**
 * Play the plan on paper: refuse one that cannot be performed, and say how every start and jump falls on the bars, where it would go
 * silent, and which decks do not share a tempo. `clock` must be playing.
 */
export function checkPlan(booth: BoothView, clockId: DeckId, moves: readonly MixMove[]): PlanCheck {
  const clock = booth[clockId];
  const start = clock.position;
  const beat = clock.grid?.period ?? 0.5;
  for (const [i, m] of moves.entries()) {
    const bad = malformed(m);
    const where = `Move ${i + 1} (${typeof m.do === "string" ? m.do : "?"} at ${num(m.at) ? m.at : "?"})`;
    if (bad) return { problem: `${where}: ${bad}.` };
    if (m.at < start + SOONEST * clock.rate)
      return { problem: `${where}: that moment has passed or is under ${SOONEST} s away. Deck ${clockId} is at ${at2(start)} now.` };
    if (m.at > clock.duration + PAST_END) return { problem: `${where}: that is more than ${PAST_END} s past the end of deck ${clockId}'s track.` };
  }

  /** `hand`: plan time until which a hand is on the record; `stops`: the record stands still when it lets go */
  type Sim = DeckView & { hand: number; stops: boolean };
  const decks: Record<DeckId, Sim> = {
    A: { ...booth.A, hand: -Infinity, stops: false },
    B: { ...booth.B, hand: -Infinity, stops: false },
  };
  const both = [decks.A, decks.B];
  const warnings: string[] = [];
  const lands: Landing[] = [];
  const hands: HandSpan[] = [];
  if (clock.loop) warnings.push(`Deck ${clockId} is in a loop, so the plan waits until that loop is released.`);

  let t = start;
  let xf = booth.crossfader;
  let fade: { from: number; to: number; at: number; until: number } | null = null;
  /** the bars the listener follows: the deck heard last, running on when it stops */
  let line: { deck: DeckId; grid: BeatGrid | null; position: number; rate: number } = {
    deck: clockId,
    grid: clock.grid,
    position: start,
    rate: clock.rate,
  };
  let quiet: { since: number; muted: DeckId | null } | null = null;
  const heardFrom = (at: number) => {
    if (quiet && at - quiet.since > 0.5 * clock.rate)
      warnings.push(
        quiet.muted
          ? `From ${at2(quiet.since)} to ${at2(at)} only deck ${quiet.muted} plays, and the crossfader keeps it silent.`
          : `Nothing plays from ${at2(quiet.since)} to ${at2(at)}.`,
      );
    quiet = null;
  };
  const listen = (at: number) => {
    const sounding = both.filter((d) => d.playing || d.hand > at);
    const g = crossfadeGains(xf, booth.curve);
    if (sounding.some((d) => (d.id === "A" ? g.a : g.b) >= UNHEARD)) return heardFrom(at);
    const muted = sounding[0]?.id ?? null;
    if (quiet && quiet.muted !== muted) heardFrom(at);
    quiet ??= { since: at, muted };
  };
  /** let the booth run on to plan time `to`, in steps short enough to follow a fade */
  const runTo = (to: number) => {
    while (t < to - 1e-9) {
      // a step ends where a record runs out or a hand stops one, so that such a moment is exact
      const ends = both.flatMap((d) => [d.playing ? t + ((d.duration - d.position) / d.rate) * clock.rate : t, d.stops ? d.hand : t]);
      const next = Math.min(to, t + 0.1, ...ends.filter((e) => e > t + 1e-6));
      const wall = (next - t) / clock.rate;
      for (const d of both) {
        if (d.stops && d.hand <= next + 1e-6) {
          d.playing = d.stops = false;
          continue;
        }
        if (!d.playing) continue;
        const free = d.position + wall * d.rate;
        if (d.loop && d.position < d.loop.end && free >= d.loop.end) d.position = d.loop.start + mod(free - d.loop.start, d.loop.end - d.loop.start);
        else if (free >= d.duration - 1e-4) {
          d.position = d.duration;
          d.playing = false;
        } else d.position = free;
      }
      const lead = decks[line.deck];
      if (lead.playing) line = { deck: lead.id, grid: lead.grid, position: lead.position, rate: lead.rate };
      else line = { ...line, position: line.position + wall * line.rate };
      if (fade && next >= fade.at) {
        xf = fade.from + (fade.to - fade.from) * Math.min(1, (next - fade.at) / Math.max(1e-6, fade.until - fade.at));
        if (next >= fade.until) fade = null;
      }
      t = next;
      listen(t);
    }
  };

  for (const { m, i } of moves.map((m, i) => ({ m, i })).sort((a, b) => a.m.at - b.m.at || a.i - b.i)) {
    runTo(m.at);
    const where = `Move ${i + 1} (${m.do} at ${m.at})`;
    if (m.do === "set") {
      if (m.control === "crossfader") {
        fade = m.over ? { from: xf, to: m.to!, at: m.at, until: m.at + m.over * beat } : null;
        if (!fade) xf = m.to!;
        listen(t);
      }
      continue;
    }
    const d = decks[m.deck!];
    const other = decks[m.deck === "A" ? "B" : "A"];
    if (!d.duration) return { problem: `${where}: deck ${d.id} has no track. Load one first.` };
    if (!isTransport(m)) continue;
    const seconds = (m.do === "jump" ? m.to : m.do === "loop" ? m.end : m.from) ?? 0;
    if (seconds < 0 || seconds > d.duration) return { problem: `${where}: deck ${d.id}'s track runs from 0 to ${at2(d.duration)}.` };
    if (d.hand > m.at + 0.02)
      return { problem: `${where}: the hand is still on deck ${d.id} then. It lets go at ${d.hand.toFixed(3)}, so do it then or later.` };
    if (m.do === "play" && d.playing) return { problem: `${where}: deck ${d.id} is already playing then. Use "jump" to move it.` };
    if (["jump", "loop", "backspin", "brake"].includes(m.do) && !d.playing) return { problem: `${where}: deck ${d.id} is not playing then.` };
    if (m.do === "scratch" && !d.playing && m.from === undefined)
      return { problem: `${where}: "from" (where the sound begins, in seconds of deck ${d.id}'s track) is needed while that deck stands still.` };
    if (m.do === "pause") d.playing = false;
    if (m.do === "loop") {
      d.loop = { start: m.from!, end: m.end! };
      if (d.position >= m.end!) d.position = m.from! + mod(d.position - m.from!, m.end! - m.from!);
    }
    if (m.do === "loop_off") d.loop = null;
    if (isGesture(m)) {
      d.hand = m.at + gestureBeats(m) * beat;
      d.stops = m.do !== "scratch";
      hands.push({ do: m.do, deck: d.id, at: m.at, until: +d.hand.toFixed(3) });
      // a crossfader move of the same moment counts, wherever it is written
      const cut = moves.find((x) => x.control === "crossfader" && Math.abs(x.at - m.at) < TOGETHER);
      const g = crossfadeGains(cut ? cut.to! : fade ? fade.to : xf, booth.curve);
      if ((d.id === "A" ? g.a : g.b) < 0.3)
        warnings.push(`Move ${i + 1}: the crossfader is away from deck ${d.id}, so the ${m.do} will hardly be heard.`);
    }
    if (m.do === "play" || m.do === "jump") {
      const lead = other.playing ? { grid: other.grid, position: other.position, rate: other.rate } : line;
      d.position = seconds;
      d.loop = null;
      d.playing = true;
      const heardBeat = lead.grid && barPhase(lead.grid, lead.position);
      const itsBeat = d.grid && barPhase(d.grid, d.position);
      let off: number | null = null;
      if (lead.grid && d.grid) {
        // half and double time count as a match: compare the bar lines in beats of what is heard
        const ratio = d.rate / d.grid.period / (lead.rate / lead.grid.period);
        const match = [0.5, 1, 2].reduce((a, b) => (Math.abs(ratio / b - 1) < Math.abs(ratio / a - 1) ? b : a));
        off = wrap(itsBeat! / match - heardBeat!, lead.grid.beatsPerBar * Math.min(1, 1 / match));
        if (other.playing && Math.abs(ratio / match - 1) > 0.002)
          warnings.push(
            `Deck ${d.id} plays at ${((60 / d.grid.period) * d.rate).toFixed(1)} BPM against ${((60 / lead.grid.period) * lead.rate).toFixed(1)}: use match_tempo first.`,
          );
        if (Math.abs(off) > 0.03)
          warnings.push(
            `Move ${i + 1}: deck ${d.id} lands ${Math.abs(off).toFixed(2)} beats ${off > 0 ? "ahead of" : "behind"} the bars being heard.`,
          );
      }
      lands.push({
        at: m.at,
        deck: d.id,
        heardBeat: heardBeat === null ? null : count(heardBeat, lead.grid!.beatsPerBar),
        itsBeat: itsBeat === null ? null : count(itsBeat, d.grid!.beatsPerBar),
        offByBeats: off === null ? null : +off.toFixed(3) + 0,
      });
    }
    listen(t);
  }

  // to the end of the last fade and gesture, then until the first deck runs out: is the other one heard?
  runTo(Math.max(t, fade ? (fade as { until: number }).until : 0, decks.A.hand, decks.B.hand) + 0.1);
  if (!both.some((d) => d.playing)) {
    warnings.push(`Nothing plays after the last move: the last deck stops at ${at2(quiet ? (quiet as { since: number }).since : t)}.`);
  } else {
    if (decks.A.playing && decks.B.playing) {
      const left = both.map((d) => (d.loop ? Infinity : ((d.duration - d.position) / d.rate) * clock.rate));
      const first = Math.min(...left);
      if (Number.isFinite(first)) runTo(t + first + 1);
    } else runTo(t + 1);
    const last = quiet as { since: number; muted: DeckId | null } | null;
    if (last?.muted) warnings.push(`From ${at2(last.since)} on only deck ${last.muted} plays, and the crossfader keeps it silent.`);
  }
  return { problem: null, lands, hands, warnings: [...new Set(warnings)] };
}
