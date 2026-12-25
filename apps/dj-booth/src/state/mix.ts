// state/mix.ts: performs a mix that was thought out in advance (`app.mix`). An agent answers in seconds and a beat lasts under one, so it
// writes down every move with the moment it belongs to (state/mix-plan.ts) and the booth makes the moves on time.
//
//   What time it is   Plan time is the clock deck's own playhead: pause, loop or seek that deck and the plan waits or moves with it.
//                     From the plan's first own move on a deck, or once that track has run out, time simply runs on.
//   Whose hand wins   The person's. A control someone else moved is left alone for the rest of the plan; taking a deck the plan started,
//                     changing its track or skipping past a move ends the plan. `ended` says why.
//   What stays        Nothing. When a deck stops, the EQ, filter and trim the plan moved on it go back; so does the FX unit after an echo.
//
// Every move is a one-off at a place in a record, not a repeating pattern, so there is no Clock here. A late timer costs milliseconds of
// the entrance and never the beat: a start is placed where the record has to be by then. Scratches are made ahead as sound and start on
// the sample.
import { cell } from "@audiorective/core";
import type { App } from "../core/app";
import { backspinGesture, brakeGesture, REACH, scratchGesture, type Gesture } from "../engine/scratch";
import type { DeckCtl } from "./deckctl";
import { gestureBeats, isGesture, isTransport, TOGETHER, type DeckId, type MixControl, type MixMove } from "./mix-plan";

export interface MadeMove extends MixMove {
  /** the context time the move belongs to */
  ctxTime: number;
  /** how long after it the booth made it, in ms; 0 = on time */
  lateMs: number;
  /** not made: a person has that control, or the deck already stands still */
  skipped?: true;
}
/** done: every move was made · replaced: a newer plan · asked: someone cancelled it · track, hand, skipped: a person took over */
export type MixEnd = "done" | "replaced" | "asked" | "track" | "hand" | "skipped";
export interface MixThought {
  why: string;
  deck: DeckId | null;
  act: MixMove["do"];
}

/** a LivePlayer start or seek is heard this many seconds after the call */
const LANDS = 0.01;
/** make a move this much early, so that a start has faded in (4 ms) and a kill has closed (about 10 ms) by the beat */
const EARLY = 0.018;
/** EQ set in the same moment as a start on that deck: done while the deck is still silent */
const PREPARE = 0.06;
/** make the sound of a gesture this long before it (seconds); one that takes the record where it is then has to wait for it */
const RENDER = 3;
const RENDER_LIVE = 0.4;
/** a playhead this far from where it should be was moved by someone */
const MOVED = 0.15;
/** show the thought behind a move this long before it, and at least this long */
const SAY_AHEAD = 1.5;
const SAY_LEAST = 0.8;
const EPS = 1e-6;
const mod = (a: number, n: number) => ((a % n) + n) % n;

interface Control {
  key: string;
  deck: DeckCtl | null;
  get(): number;
  set(v: number): void;
}
interface Ramp {
  control: Control;
  from: number;
  to: number;
  start: number;
  length: number;
}
interface Queued {
  m: MixMove;
  /** place in the plan as it was written */
  i: number;
  /** seconds before `m.at` to make it */
  early: number;
  /** a gesture, made ahead for this tempo */
  made?: { gesture: Gesture; sound: AudioBuffer; rate: number };
}
/** a control the plan moved: what to put back, and the value that is ours to undo */
interface Undo {
  control: Control;
  value: number;
  ours: number;
}
type Fx = App["engine"]["fx"]["state"];
const copyFx = (s: Fx): Fx => ({ ...s, target: new Set(s.target), level: { ...s.level } });
const fxText = (s: Fx) => JSON.stringify([s.kind, s.on, s.wet, s.beats, [...s.target].sort(), s.level]);

export class MixPlayer {
  readonly running = cell(false);
  /** the thought behind the move that comes up or was just made; null when there is nothing to say */
  readonly thought = cell<MixThought | null>(null);
  /** how the last plan ended */
  readonly ended = cell<{ reason: MixEnd; deck: DeckId | null; made: number; left: number } | null>(null);
  /** the moves of the current or last plan as they were made */
  readonly made: MadeMove[] = [];

  private clock: DeckCtl | null = null;
  private queue: Queued[] = [];
  private ramps: Ramp[] = [];
  private timer = 0;

  /** plan time: seconds in the clock deck's track, at context time `seen` */
  private t = 0;
  private seen = 0;
  private rate = 1;
  /** seconds of one beat in the clock deck's track */
  private beat = 0.5;
  /** plan time follows the clock deck's playhead (until the plan moves a deck or the track runs out) */
  private riding = false;
  /** at the last look the clock deck stood still or was in someone's hand */
  private held = false;
  /** the clock deck stopped for good (its next track has nothing to do with this plan): the last tempo stays */
  private clockGone = false;
  /** the other deck was at the clock deck's tempo when the plan began, so it follows a change of it */
  private follow: { deck: DeckCtl; tempo: number; clockTempo: number } | null = null;

  /** decks this plan started, and where each was at the last look */
  private started = new Set<DeckCtl>();
  private readonly places = new Map<DeckCtl, { pos: number; seen: number }>();
  /** hands on records: until which context time, and whether the record stands still then */
  private readonly hands = new Map<DeckCtl, { until: number; stops: Gesture | null }>();
  private readonly tracks = new Map<DeckCtl, string | undefined>();
  private acting = false;

  /** every control the plan moves, with the value it should have now; another value means someone else moved it */
  private readonly expected = new Map<string, number>();
  private readonly taken = new Set<string>();
  private readonly before = new Map<string, Undo>();
  /** undo of a deck that has just stopped, about to happen */
  private readonly leaving = new Map<string, Undo>();
  private fx: { before: Fx; ours: Fx } | null = null;
  private fxSeen = "";
  private fxTimer = 0;

  private saidAt = 0;
  private saidFor = 0;
  private thoughtTimer = 0;

  constructor(private readonly app: App) {
    for (const c of app.decks) {
      c.deck.cells.playing.subscribe((on) => !on && this.onStop(c), { immediate: false });
      c.track.subscribe(() => this.onTrack(c), { immediate: false });
    }
  }

  /** perform `moves` (already through `checkPlan`) against `clock`, which is playing; an earlier plan ends */
  start(clock: DeckCtl, moves: readonly MixMove[]) {
    const { app } = this;
    if (this.running.value) this.end("replaced", null);
    else this.started.clear();
    // a corrected plan keeps the decks the one before it started; the clock deck may be paused again without ending anything
    this.started.delete(clock);
    this.places.clear();
    this.made.length = 0;
    this.clock = clock;
    this.riding = true;
    this.held = false;
    this.seen = app.ctx.currentTime;
    this.t = clock.deck.positionAt(this.seen);
    this.rate = clock.deck.params.rate.value;
    this.beat = clock.grid?.period ?? (60 / app.masterBpm()) * this.rate;
    this.clockGone = false;
    const other = app.other(clock);
    const matched = app.syncRatio(other, clock);
    this.follow =
      matched !== null && Math.abs(matched / other.tempo - 1) < 0.002 ? { deck: other, tempo: other.tempo, clockTempo: clock.tempo } : null;
    for (const c of app.decks) this.tracks.set(c, c.track.value?.id);

    // take stock, so that a hand on a control counts from now on and not only after the plan has touched it
    this.expected.clear();
    this.taken.clear();
    for (const m of moves)
      if (m.do === "set") {
        const c = this.control(m);
        this.expected.set(c.key, c.get());
      }
    this.fxSeen = fxText(app.engine.fx.state);

    this.queue = this.inOrder(moves);
    this.saidFor = -Infinity;
    this.running.value = true;
    this.tick();
  }

  /** the moves with their head starts; the ones that move a deck keep the order they were written in */
  private inOrder(moves: readonly MixMove[]): Queued[] {
    const together = (a: MixMove, b: MixMove) => Math.abs(a.at - b.at) < TOGETHER;
    const list = moves.map<Queued>((m, i) => {
      const prepares =
        m.do === "set" && m.control !== "crossfader" && !m.over && moves.some((p) => p.do === "play" && p.deck === m.deck && together(p, m));
      // a start at the very beginning of a track has nothing before it to fade in over
      const atZero = (m.do === "play" ? m.from! : m.do === "jump" ? m.to! : 1) < EARLY - LANDS;
      return { m, i, early: prepares ? PREPARE : atZero ? LANDS : EARLY };
    });
    const written = [...list].sort((a, b) => a.m.at - b.m.at || a.i - b.i);
    for (const deck of ["A", "B"] as const) {
      let last = -Infinity;
      for (const q of written) {
        if (q.m.deck !== deck || !isTransport(q.m)) continue;
        // never before the move on this deck that comes first
        q.early = Math.min(q.early, q.m.at - last);
        last = q.m.at - q.early;
      }
    }
    return written.sort((a, b) => a.m.at - a.early - (b.m.at - b.early));
  }

  /** stop performing. Decks and controls stay where they are; what the plan changed on a stopped deck goes back. */
  cancel(reason: MixEnd = "asked", deck: DeckCtl | null = null) {
    if (!this.running.value) return;
    this.end(reason, deck);
    if (reason === "track" || reason === "hand" || reason === "skipped")
      this.app.notify(`notice.mix.${reason}`, { deck: deck?.id ?? this.clock!.id }, "info");
  }

  /** the next move and the seconds until it; `inSeconds` is null while the plan waits for the clock deck */
  next(): { move: MixMove; inSeconds: number | null } | null {
    const q = this.queue[0];
    if (!q) return null;
    const gone = (this.app.ctx.currentTime - this.seen) * this.rate;
    return { move: q.m, inSeconds: this.waiting ? null : Math.max(0, (q.m.at - this.t - gone) / this.rate) };
  }
  get left() {
    return this.queue.length;
  }
  /** the deck the plan's times belong to */
  get clockDeck(): DeckId | null {
    return this.clock?.id ?? null;
  }

  // ---------- time
  /** the clock deck stands still or is being scratched by hand, and the plan has not moved a deck yet: nothing comes closer */
  private get waiting() {
    const { playing, scrubbing } = this.clock!.deck.cells;
    return this.riding && (!playing.value || scrubbing.value);
  }
  /** bring plan time up to `now`; false when that ended the plan */
  private advance(now: number): boolean {
    const d = this.clock!.deck;
    const playing = d.cells.playing.value;
    if (playing && !this.clockGone) this.rate = d.params.rate.value;
    const wall = now - this.seen;
    this.seen = now;
    if (!this.riding) {
      this.t += wall * this.rate;
      return true;
    }
    const pos = d.positionAt(now);
    const foreseen = this.t + (this.held ? 0 : wall * this.rate);
    const scrubbing = d.cells.scrubbing.value;
    const passed = (to: number) => this.queue.some((q) => q.m.at < to - MOVED);
    if (pos >= d.duration - 0.001 && !scrubbing) {
      // the record ran out: a move may lie past its end, so time runs on. Moved to its end by hand, it has passed what lay before.
      if (foreseen < d.duration - MOVED && passed(d.duration)) {
        this.cancel("skipped", this.clock);
        return false;
      }
      this.riding = false;
      this.held = false;
      this.clockGone = !playing;
      this.t = Math.max(d.duration, foreseen);
      return true;
    }
    const still = !playing || scrubbing;
    const moved = this.held || pos - foreseen > MOVED;
    this.held = still;
    this.t = pos;
    if (!still && moved && passed(pos)) {
      this.cancel("skipped", this.clock);
      return false;
    }
    return true;
  }
  /** a deck the plan started that is no longer where it left it: someone jumped, scratched or cued it */
  private grabbed(now: number): DeckCtl | null {
    for (const c of this.started) {
      const { playing, scrubbing, loop } = c.deck.cells;
      if (scrubbing.value) return c;
      const was = this.places.get(c);
      const pos = c.deck.positionAt(now);
      this.places.set(c, { pos, seen: now });
      if (!playing.value || !was || loop.value || pos >= c.deck.duration - 0.001) continue;
      if (Math.abs(pos - was.pos - (now - was.seen) * c.deck.effectiveRate) > MOVED) return c;
    }
    return null;
  }
  /** the person changed the tempo of the clock deck: the deck that was matched to it stays matched, unless it was moved as well */
  private keepTempo() {
    const f = this.follow;
    if (!f || this.clockGone) return;
    if (Math.abs(f.deck.tempo - f.tempo) > EPS) return void (this.follow = null);
    if (this.clock!.tempo === f.clockTempo) return;
    f.deck.setTempoRatio((f.tempo * this.clock!.tempo) / f.clockTempo);
    f.tempo = f.deck.tempo;
    f.clockTempo = this.clock!.tempo;
  }

  private tick() {
    window.clearTimeout(this.timer);
    const now = this.app.ctx.currentTime;
    if (!this.advance(now)) return;
    const theirs = this.grabbed(now);
    if (theirs) return this.cancel("hand", theirs);
    this.keepTempo();
    this.letGo(now);
    this.prepare();
    while (!this.waiting && this.queue.length && this.queue[0]!.m.at - this.queue[0]!.early * this.rate <= this.t) {
      this.make(this.queue.shift()!, now);
      if (!this.running.value) return; // the move found the deck in someone's hands
    }
    this.moveRamps();
    this.say();
    if (!this.queue.length && !this.ramps.length && !this.hands.size) return this.end("done", null);
    // sleep most of the way, then look every few ms; a seek or a pause of the clock deck is seen within 40 ms
    const q = this.queue[0];
    const until = Math.min(...[...this.hands.values()].map((h) => h.until - now));
    const ms = Math.min(until, q ? (q.m.at - q.early * this.rate - this.t) / this.rate - 0.005 : Infinity) * 1000;
    this.timer = window.setTimeout(() => this.tick(), Math.min(this.ramps.length ? 8 : 40, Math.max(1, ms)));
  }

  // ---------- moves
  private deckOf(m: MixMove) {
    return m.deck === "B" ? this.app.B : this.app.A;
  }
  /** nothing on this deck will be heard any more */
  private isOver(c: DeckCtl) {
    return (
      !c.deck.cells.playing.value && !this.hands.has(c) && !this.queue.some((q) => (q.m.do === "play" || q.m.do === "scratch") && q.m.deck === c.id)
    );
  }
  private make(q: Queued, now: number) {
    const { m } = q;
    /** seconds since the moment the move belongs to (negative: still to come) */
    const since = (this.t - m.at) / this.rate;
    const c = this.deckOf(m);
    if (m.do === "play" && c.deck.cells.playing.value) return this.cancel("hand", c);
    let done = true;
    if (isTransport(m)) {
      this.riding = false;
      this.places.delete(c);
      this.acting = true;
      try {
        this.moveDeck(q, c, now, since);
      } finally {
        this.acting = false;
      }
    } else if (m.do === "echo") done = this.echo(c, m);
    else if (m.do === "echo_off") this.echoOff(c);
    else done = this.set(m);
    const late = since + (m.do === "play" || m.do === "jump" ? LANDS : 0);
    this.log(m, now - since, late, done);
  }
  private log(m: MixMove, ctxTime: number, late: number, done = true) {
    this.made.push({ ...m, ctxTime, lateMs: Math.max(0, +(late * 1000).toFixed(1)), ...(done ? {} : { skipped: true as const }) });
  }
  private moveDeck(q: Queued, c: DeckCtl, now: number, since: number) {
    const { m } = q;
    c.cancelJump();
    if (m.do === "play" || m.do === "jump") {
      if (m.do === "jump" && !c.deck.cells.playing.value) return;
      c.sync.value = false; // SYNC would move the start onto its own idea of the bar
      c.loopExit(); // a place outside a running loop cannot be reached
      // a loop given for the same moment goes in first: the player takes both in one step
      const k = this.queue.findIndex((x) => x.m.do === "loop" && x.m.deck === m.deck && Math.abs(x.m.at - m.at) < TOGETHER);
      if (k >= 0) {
        const loop = this.queue.splice(k, 1)[0]!.m;
        c.setLoop(loop.from!, loop.end!);
        this.log(loop, now - since, since);
      }
      /** where the deck has to be at context time `at`, to be at the asked place at the moment itself */
      const place = (at: number) => Math.max(0, (m.do === "play" ? m.from! : m.to!) + (at - now + since) * c.deck.effectiveRate);
      c.deck.seek(place(this.app.ctx.currentTime + LANDS));
      if (m.do === "play") {
        c.deck.play();
        this.started.add(c);
      }
      // The clock can tick between this reading of it and the player's own, and a page that stalled spends more: put the record where it belongs.
      for (let tries = 0; k < 0 && tries < 3; tries++) {
        const soon = this.app.ctx.currentTime + 0.1;
        if (Math.abs(c.deck.positionAt(soon) - place(soon)) < 0.001) break;
        c.deck.seek(place(this.app.ctx.currentTime + LANDS));
      }
    } else if (m.do === "pause") c.deck.pause();
    else if (m.do === "loop_off") c.loopExit();
    else if (m.do === "loop") {
      const p = c.deck.positionAt(now + LANDS);
      c.setLoop(m.from!, m.end!);
      // already past the end: go on where the loop would be by now
      if (p >= m.end!) c.deck.seek(m.from! + mod(p - m.from!, m.end! - m.from!));
    } else {
      this.render(q);
      if (!q.made) return;
      if (!c.deck.cells.playing.value) c.deck.seek(q.made.gesture.positionAt(0)); // the record is held where the sound begins
      c.hand.play(q.made.gesture, q.made.sound, now - since);
      const stops = m.do === "scratch" ? null : q.made.gesture;
      if (stops) c.hand.stayShut();
      this.hands.set(c, { until: now - since + q.made.gesture.duration, stops });
    }
  }

  // ---------- hands on records
  private render(q: Queued) {
    const { m } = q;
    if (q.made && Math.abs(q.made.rate - this.rate) < 1e-4) return;
    const c = this.deckOf(m);
    const seconds = (gestureBeats(m) * this.beat) / this.rate;
    const speed = c.deck.effectiveRate;
    const at = this.seen + (m.at - this.t) / this.rate;
    const from = m.from ?? c.deck.positionAt(at);
    const gesture =
      m.do === "scratch"
        ? scratchGesture(from, m.phrase!, seconds / m.phrase!.length, m.reach ?? REACH, speed)
        : m.do === "backspin"
          ? backspinGesture(from, seconds, speed)
          : brakeGesture(from, seconds, speed);
    const sound = c.hand.render(gesture);
    q.made = sound ? { gesture, sound, rate: this.rate } : undefined;
  }
  /** make the sound of coming gestures, one per look, so that nothing has to wait for it on the beat */
  private prepare() {
    if (this.waiting) return;
    for (const [k, q] of this.queue.entries()) {
      const ahead = (q.m.at - this.t) / this.rate;
      if (ahead > RENDER) return;
      if (!isGesture(q.m) || (q.made && Math.abs(q.made.rate - this.rate) < 1e-4)) continue;
      // it takes the record where it is by then: not before the moves that lead there
      const moves = this.queue.slice(0, k).some((p) => p.m.deck === q.m.deck && isTransport(p.m));
      if (q.m.from === undefined && (moves || ahead > RENDER_LIVE)) continue;
      return this.render(q);
    }
  }
  /** a gesture is over; after a backspin or a brake the record stands still */
  private letGo(now: number) {
    for (const [c, h] of this.hands) {
      if (now < h.until) continue;
      this.hands.delete(c);
      if (!h.stops) continue;
      this.acting = true;
      c.deck.pause();
      this.acting = false;
      c.deck.seek(Math.max(0, h.stops.positionAt(h.stops.duration)));
      window.setTimeout(() => c.hand.release(), 20); // once the deck has faded out behind its gate
    }
  }

  // ---------- controls
  private control(m: MixMove): Control {
    const { app } = this;
    if (m.control === "crossfader")
      return {
        key: "crossfader",
        deck: null,
        get: () => app.engine.xf.pos,
        set: (v) => void app.commands.run("xfader.set", "down", { position: v }),
      };
    const deck = this.deckOf(m);
    const p = deck.strip.params;
    const name = m.control as Exclude<MixControl, "crossfader">;
    const param = name === "filter" ? p.color : name === "trim" ? p.trimDb : p[name];
    return { key: `${deck.id}.${name}`, deck, get: () => param.value, set: (v) => void (param.value = v) };
  }
  /** someone else moved the control: it is theirs for the rest of the plan */
  private isTaken(c: Control): boolean {
    const ours = this.expected.get(c.key);
    if (ours !== undefined && Math.abs(c.get() - ours) > EPS) {
      this.taken.add(c.key);
      this.before.delete(c.key);
    }
    return this.taken.has(c.key);
  }
  private write(c: Control, v: number) {
    const was = c.get();
    c.set(v);
    const ours = c.get();
    this.expected.set(c.key, ours);
    if (!c.deck) return;
    // the oldest value counts, unless somebody has changed the control since the plan (or the one before) left it
    const old = this.before.get(c.key) ?? this.leaving.get(c.key);
    this.leaving.delete(c.key);
    this.before.set(c.key, { control: c, value: old && Math.abs(was - old.ours) <= EPS ? old.value : was, ours });
  }
  private set(m: MixMove): boolean {
    const c = this.control(m);
    this.ramps = this.ramps.filter((r) => r.control.key !== c.key); // the newer move wins
    if (this.isTaken(c) || (c.deck && this.isOver(c.deck))) return false;
    if (!m.over) this.write(c, m.to!);
    else this.ramps.push({ control: c, from: c.get(), to: m.to!, start: m.at, length: m.over * this.beat });
    return true;
  }
  private moveRamps() {
    this.ramps = this.ramps.filter((r) => {
      const k = (this.t - r.start) / r.length;
      if (k <= 0) return true;
      if (this.isTaken(r.control)) return false;
      this.write(r.control, r.from + (r.to - r.from) * Math.min(1, k));
      return k < 1;
    });
  }
  /** a deck stopped: put its controls back, after its 10 ms fade-out unless `now`. What the plan sets from here on is for a later start. */
  private putBack(c: DeckCtl, now = false) {
    for (const [key, u] of this.before)
      if (u.control.deck === c) {
        this.before.delete(key);
        this.leaving.set(key, u);
      }
    const put = () => {
      for (const [key, u] of this.leaving) {
        if (u.control.deck !== c) continue;
        this.leaving.delete(key);
        if (Math.abs(u.control.get() - u.ours) > EPS) continue;
        u.control.set(u.value);
        if (this.expected.has(key)) this.expected.set(key, u.control.get());
      }
    };
    if (now) put();
    else window.setTimeout(put, 60);
  }

  // ---------- the FX unit
  private echo(c: DeckCtl, m: MixMove): boolean {
    const s = this.app.engine.fx.state;
    if (fxText(s) !== this.fxSeen || this.isOver(c)) return false; // someone else uses the unit
    window.clearTimeout(this.fxTimer);
    const before = this.fx?.before ?? copyFx(s);
    s.target = new Set([...(this.fx ? s.target : []), c.id]);
    s.kind = "echo";
    s.on = true;
    s.beats = m.beats ?? s.beats;
    s.wet = m.wet ?? s.wet;
    s.level[c.id] = 1;
    this.app.refreshFx();
    this.fx = { before, ours: copyFx(s) };
    this.fxSeen = fxText(s);
    return true;
  }
  /** stop feeding the echo from this deck and let it ring out; then the unit goes back to what it was */
  private echoOff(c: DeckCtl) {
    const s = this.app.engine.fx.state;
    if (!this.fx?.ours.target.has(c.id)) return;
    const untouched = fxText(s) === this.fxSeen;
    s.target = new Set([...s.target].filter((x) => x !== c.id));
    this.fx.ours.target.delete(c.id);
    this.app.refreshFx();
    if (untouched) this.fxSeen = fxText(s);
    if (this.fx.ours.target.size) return;
    // nine repeats at the unit's feedback are 60 dB down
    const seconds = Math.min(10, (9 * s.beats * 60) / this.app.masterBpm());
    window.clearTimeout(this.fxTimer);
    this.fxTimer = window.setTimeout(() => this.fxBack(), seconds * 1000);
  }
  /** each setting that still is what the plan made it goes back; one somebody changed since stays theirs */
  private fxBack() {
    if (!this.fx) return;
    const { before, ours } = this.fx;
    const s = this.app.engine.fx.state;
    const untouched = fxText(s) === this.fxSeen;
    if (s.kind === ours.kind) s.kind = before.kind;
    if (s.on === ours.on) s.on = before.on;
    if (s.wet === ours.wet) s.wet = before.wet;
    if (s.beats === ours.beats) s.beats = before.beats;
    for (const k of ["A", "B", "M"] as const) if (s.level[k] === ours.level[k]) s.level[k] = before.level[k];
    if (!s.target.size) s.target = new Set(before.target);
    this.fx = null;
    this.app.refreshFx();
    if (untouched) this.fxSeen = fxText(s);
  }

  // ---------- what happens around the plan
  private onStop(c: DeckCtl) {
    const byHand = !this.acting && c.deck.positionAt() < c.deck.duration - 0.001;
    // the person pauses the record the plan waits for: everything stays as it is until it plays again
    if (this.running.value && byHand && this.riding && c === this.clock) return;
    if (this.running.value && byHand && (this.started.has(c) || this.hands.has(c))) this.cancel("hand", c);
    if (c === this.clock) this.clockGone = true;
    this.started.delete(c);
    this.ramps = this.ramps.filter((r) => r.control.deck !== c);
    this.echoOff(c);
    this.putBack(c);
  }
  private onTrack(c: DeckCtl) {
    if (!this.running.value || c.track.value?.id === this.tracks.get(c)) return;
    this.tracks.set(c, c.track.value?.id);
    if (this.queue.some((q) => q.m.deck === c.id) || this.hands.has(c) || (this.riding && c === this.clock)) this.cancel("track", c);
  }
  private end(reason: MixEnd, deck: DeckCtl | null) {
    window.clearTimeout(this.timer);
    const left = this.queue.length;
    this.queue = [];
    this.ramps = [];
    for (const c of this.hands.keys()) c.hand.stop();
    this.hands.clear();
    this.riding = false;
    this.running.value = false;
    this.ended.value = { reason, deck: deck?.id ?? null, made: this.made.length, left };
    for (const c of this.app.decks) {
      if (reason !== "done") this.echoOff(c);
      if (c.deck.cells.playing.value) continue;
      this.echoOff(c);
      this.putBack(c, reason === "replaced"); // at once: the next plan takes stock from here
    }
    window.clearTimeout(this.thoughtTimer);
    if (reason !== "done") this.thought.value = null;
    // the last thought stays for a moment
    else this.thoughtTimer = window.setTimeout(() => !this.running.value && (this.thought.value = null), 4000);
  }

  // ---------- thinking out loud
  /** moves made in the same moment share the thought of the first one written */
  private say() {
    const now = this.app.ctx.currentTime;
    // the clock deck was moved back: that thought has to wait again
    if (this.saidFor - this.t > (SAY_AHEAD + 0.5) * this.rate) {
      this.saidFor = -Infinity;
      this.thought.value = null;
    }
    const shown = this.thought.value !== null;
    if (shown && (this.t < this.saidFor || now - this.saidAt < SAY_LEAST)) return; // its move is still to come
    const later = this.queue.filter((q) => q.m.at > this.saidFor + 0.05);
    const first = Math.min(...later.map((q) => q.m.at));
    const q = later.filter((q) => q.m.at < first + 0.05).sort((a, b) => a.i - b.i)[0];
    if (q && (q.m.at - this.t) / this.rate <= SAY_AHEAD) {
      this.saidFor = q.m.at;
      this.saidAt = now;
      this.thought.value = { why: q.m.why.trim(), deck: q.m.deck ?? null, act: q.m.do };
    } else if (shown && !this.hands.size && now - this.saidAt > SAY_AHEAD + 4) this.thought.value = null;
  }
}
