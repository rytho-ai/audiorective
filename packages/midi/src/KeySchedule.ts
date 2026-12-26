import { type Keys, allNotesOff, heldSince, newKeys, noteOff, pickVoice, setPedal, setVoices, settle, strikeOn } from "./keyRules";

/** What was asked, at a time. `value`: a note's velocity, the strike a release answers, the pedal (0 or 1), the number of voices. */
interface Ask {
  readonly kind: "on" | "off" | "pedal" | "all" | "voices";
  readonly time: number;
  /** Among asks of one time: 0 before 1 before 2, then in the order they came. */
  readonly rank: number;
  readonly id: number;
  readonly key: number;
  readonly value: number;
  readonly glide: number;
  /** The voice a note was given; it keeps it whatever is asked later. */
  voice: number;
  /** Everything the rules remember right after this ask; kept for some asks, to go on from. */
  after?: Float64Array;
  /** How many changes there were up to then. */
  changes: number;
}
/** What a strike is known by, to take it back. */
export type Strike = Readonly<Pick<Ask, "id" | "time" | "voice">>;
/** What a voice gives. `strike` is no signal: its value is the number (`Strike.id`) of the strike whose pitch and velocity the voice gives. */
export const OUTPUTS = ["pitch", "gate", "velocity", "trig", "strike"] as const;
/** One output of one voice takes a value: at once, or, for the pitch, in a glide of so many seconds. Pitch in octaves from C4. */
export interface Change {
  readonly time: number;
  /** `voice * OUTPUTS.length` plus the output's place in `OUTPUTS`. */
  readonly lane: number;
  readonly value: number;
  readonly glide: number;
}
/** What to write to one output: from `from` on, these changes in place of all that was written before. */
export interface Rewrite {
  readonly voice: number;
  readonly output: (typeof OUTPUTS)[number];
  readonly from: number;
  readonly changes: readonly Change[];
}

/** Asks are kept this long after their time, in seconds: a late release or note still finds its place. */
const KEEP = 1;
/** Every so many asks the state is kept. */
const STRIDE = 16;
/** Numbers kept per voice to see what changed. */
const SEEN = 6;

/**
 * The key rules over a list of what was asked, for one who schedules ahead: notes may come in any order, for any time, and be taken back.
 * The rules only go forward, so a change at a time plays them again from there; what comes out is compared with what was there before, and only the difference is handed on.
 * Times are in seconds.
 */
export class KeySchedule {
  private readonly memory: Float64Array;
  private readonly k: Keys;
  private readonly numbers: readonly (keyof Keys)[];
  /** The state before the first ask. */
  private base: Float64Array;
  private readonly asks: Ask[] = [];
  private changes: Change[] = [];
  /** Per lane: its last change among the forgotten ones. */
  private readonly past: (Change | undefined)[] = [];
  private ids = 0;
  /** The time of the last change of the number of voices: nothing new goes before it. */
  private floor = -Infinity;
  /** What each output of each voice was last seen at: pitch goal, its pull, gate, velocity, trigger, strike. */
  private readonly seen: Float64Array;
  /** The note each voice plays once all that is asked has happened, -1 for none. */
  notes: number[];

  constructor(private readonly voices: number) {
    // one block of memory, so that keeping the state is one copy
    const shape = newKeys();
    const lists = Object.entries(shape).filter((e): e is [string, Float64Array] => typeof e[1] !== "number");
    this.numbers = Object.keys(shape).filter((name) => typeof shape[name as keyof Keys] === "number") as (keyof Keys)[];
    this.memory = new Float64Array(lists.reduce((n, [, list]) => n + list.length, this.numbers.length));
    let at = this.numbers.length;
    for (const [name, list] of lists) {
      const view = this.memory.subarray(at, (at += list.length));
      view.set(list);
      shape[name as "note"] = view;
    }
    this.k = shape;
    shape.voices = voices;
    shape.sampleRate = 1; // the rules count in seconds then
    this.seen = new Float64Array(voices * SEEN);
    this.base = this.keep();
    this.notes = Array.from({ length: voices }, () => -1);
  }

  /** Strikes a note. The voice is chosen for `time`, given all that is asked so far. */
  on(time: number, key: number, velocity: number, glide: number): { strike: Strike; rewrites: Rewrite[] } {
    const ask = this.ask("on", Math.max(time, this.floor), 1, key, velocity, glide);
    const rewrites = this.play(this.insert(ask));
    return { strike: ask, rewrites };
  }
  /** Lets go of the strike of `key` that sounds at `time`; with `since`, of one that began by then. A strike asked for later is another one, and goes on. */
  off(time: number, key: number, glide: number, since = Infinity): Rewrite[] {
    let struck = -Infinity;
    for (let i = this.asks.length - 1; i >= 0 && struck === -Infinity; i--) {
      const a = this.asks[i]!;
      if (a.kind === "on" && a.key === key && a.time <= time && a.time <= since + 1e-6) struck = a.time;
    }
    if (struck === -Infinity) {
      this.recall(this.base);
      const held = heldSince(this.k, key);
      if (held < 0 || held > time || held > since + 1e-6) return [];
      struck = held;
    }
    return this.play(this.insert(this.ask("off", time, struck < time ? 0 : 2, key, struck, glide)));
  }
  pedal(time: number, down: boolean): Rewrite[] {
    return this.play(this.insert(this.ask("pedal", time, 0, 0, down ? 1 : 0, 0)));
  }
  allOff(time: number): Rewrite[] {
    return this.play(this.insert(this.ask("all", time, 1, 0, 0, 0)));
  }
  /** Only the first `count` voices play from `time` on; what was to start later on the others never does. */
  setVoices(time: number, count: number): Rewrite[] {
    let first = this.asks.length;
    for (let i = this.asks.length - 1; i >= 0; i--) {
      const a = this.asks[i]!;
      if (a.kind !== "on" || a.time <= time || a.voice < count) continue;
      this.asks.splice(i, 1);
      first = i;
    }
    this.floor = time;
    const at = this.insert(this.ask("voices", time, 1, 0, count, 0));
    return this.play(Math.min(first, at));
  }
  /** Takes a strike back, with the releases that answer it: what it stole or cut short comes back. */
  retract(strike: Strike): Rewrite[] {
    const at = this.asks.findIndex((a) => a.id === strike.id);
    if (at < 0) return [];
    const { key, time } = this.asks[at]!;
    this.asks.splice(at, 1);
    if (!this.asks.some((a) => a.kind === "on" && a.key === key && a.time === time))
      for (let i = this.asks.length - 1; i >= at; i--)
        if (this.asks[i]!.kind === "off" && this.asks[i]!.key === key && this.asks[i]!.value === time) this.asks.splice(i, 1);
    return this.play(at);
  }
  /** Forgets what is over at `now`. */
  forget(now: number): void {
    let last = -1;
    for (let i = 0; i < this.asks.length && this.asks[i]!.time < now - KEEP; i++) if (this.asks[i]!.after) last = i;
    if (last < STRIDE) return; // not worth it yet
    const { after, changes } = this.asks[last]!;
    this.base = after!;
    this.asks.splice(0, last + 1);
    for (let i = 0; i < changes; i++) this.past[this.changes[i]!.lane] = this.changes[i];
    this.changes = this.changes.slice(changes);
    for (const a of this.asks) a.changes -= changes;
  }
  /** The last change of one output of one voice before `time`; undefined while it is still at rest (0). */
  before(voice: number, output: (typeof OUTPUTS)[number], time: number): Change | undefined {
    const lane = voice * OUTPUTS.length + OUTPUTS.indexOf(output);
    for (let i = this.changes.length - 1; i >= 0; i--) if (this.changes[i]!.lane === lane && this.changes[i]!.time < time) return this.changes[i];
    return this.past[lane];
  }
  /** The numbers of the strikes that may still speak on a voice: those asked for and those a kept state remembers. */
  strikes(): Set<number> {
    const ids = new Set(this.asks.map((a) => a.id));
    this.recall(this.base);
    const { by, dueBy, stackBy } = this.k;
    for (const list of [by, dueBy, stackBy]) for (const id of list) ids.add(id);
    return ids;
  }
  /** How many asks are kept, for tests. */
  get size(): number {
    return this.asks.length;
  }

  private ask(kind: Ask["kind"], time: number, rank: number, key: number, value: number, glide: number): Ask {
    return { kind, time, rank, id: ++this.ids, key, value, glide, voice: -1, changes: 0 };
  }
  /** Puts an ask in its place, after those of the same time and rank. */
  private insert(ask: Ask): number {
    let i = this.asks.length;
    while (i > 0 && (this.asks[i - 1]!.time > ask.time || (this.asks[i - 1]!.time === ask.time && this.asks[i - 1]!.rank > ask.rank))) i--;
    this.asks.splice(i, 0, ask);
    return i;
  }
  private keep(): Float64Array {
    this.numbers.forEach((name, i) => (this.memory[i] = this.k[name] as number));
    return this.memory.slice();
  }
  private recall(state: Float64Array): void {
    this.memory.set(state);
    this.numbers.forEach((name, i) => ((this.k as unknown as Record<string, number>)[name] = this.memory[i]!));
  }
  /** Notes what changed since the last look. */
  private look(time: number, quiet = false): void {
    const { k, seen } = this;
    for (let v = 0; v < this.voices; v++) {
      const at = v * SEEN;
      const say = (output: number, value: number, glide: number) =>
        quiet || this.changes.push({ time, lane: v * OUTPUTS.length + output, value, glide });
      const trig = k.triggerEnd[v]! >= 0 ? 1 : 0;
      if (k.goal[v] !== seen[at] || k.pull[v] !== seen[at + 1]) say(0, k.goal[v]!, k.pull[v]! > 0 ? k.glide : 0);
      if (k.gate[v] !== seen[at + 2]) say(1, k.gate[v]!, 0);
      if (k.velocity[v] !== seen[at + 3]) say(2, k.velocity[v]!, 0);
      if (trig !== seen[at + 4]) say(3, trig, 0);
      if (k.by[v] !== seen[at + 5]) say(4, k.by[v]!, 0);
      seen[at] = k.goal[v]!;
      seen[at + 1] = k.pull[v]!;
      seen[at + 2] = k.gate[v]!;
      seen[at + 3] = k.velocity[v]!;
      seen[at + 4] = trig;
      seen[at + 5] = k.by[v]!;
    }
  }
  /** What waits for a time before `end` happens. */
  private run(end: number): void {
    const { k } = this;
    for (;;) {
      let next = Infinity;
      for (let v = 0; v < this.voices; v++) {
        if (k.due[v]! >= 0 && k.due[v]! < next) next = k.due[v]!;
        if (k.triggerEnd[v]! >= 0 && k.triggerEnd[v]! < next) next = k.triggerEnd[v]!;
      }
      if (next === Infinity || next > end) return;
      for (let v = 0; v < this.voices; v++) settle(k, v, next);
      this.look(next);
    }
  }
  private apply(ask: Ask, index: number): void {
    const { k } = this;
    if (ask.kind === "pedal") return setPedal(k, ask.value);
    if (ask.kind === "all") return allNotesOff(k);
    if (ask.kind === "voices") return setVoices(k, ask.value);
    k.glide = ask.glide;
    if (ask.kind === "off") return noteOff(k, ask.key, ask.value);
    if (ask.voice < 0 || ask.voice >= k.voices) {
      k.booked.fill(0);
      if (k.voices > 1) {
        for (let i = index + 1; i < this.asks.length; i++) if (this.asks[i]!.voice >= 0) k.booked[this.asks[i]!.voice] = 1;
        ask.voice = pickVoice(k, ask.key);
        k.booked.fill(0);
      } else ask.voice = 0;
    }
    k.asker = ask.id;
    strikeOn(k, ask.voice, ask.key, ask.value, ask.time);
  }
  /** Plays the asks from `first` on again and returns what that changes. */
  private play(first: number): Rewrite[] {
    let from = Math.min(first, this.asks.length) - 1;
    while (from >= 0 && !this.asks[from]!.after) from--;
    this.recall(from < 0 ? this.base : this.asks[from]!.after!);
    this.look(0, true);
    const before = this.changes.splice(from < 0 ? 0 : this.asks[from]!.changes);
    const kept = this.changes.length;
    for (let i = from + 1; i < this.asks.length; i++) {
      const ask = this.asks[i]!;
      this.run(ask.time);
      this.apply(ask, i);
      this.look(ask.time);
      ask.changes = this.changes.length;
      ask.after = i % STRIDE === 0 || i >= this.asks.length - 4 ? this.keep() : undefined;
    }
    const old = this.asks.length - 5;
    if (old >= 0 && old % STRIDE !== 0) this.asks[old]!.after = undefined;
    this.notes = Array.from({ length: this.voices }, (_, v) => (this.k.held[v]! > 0 ? this.k.note[v]! : -1));
    this.run(Infinity);
    return this.compare(before, this.changes.slice(kept));
  }
  private compare(before: readonly Change[], after: readonly Change[]): Rewrite[] {
    const lanes = new Map<number, [Change[], Change[]]>();
    [before, after].forEach((list, side) => {
      for (const c of list) {
        let lane = lanes.get(c.lane);
        if (!lane) lanes.set(c.lane, (lane = [[], []]));
        lane[side]!.push(c);
      }
    });
    const out: Rewrite[] = [];
    for (const [lane, [was, is]] of lanes) {
      let i = 0;
      while (i < was.length && i < is.length && was[i]!.time === is[i]!.time && was[i]!.value === is[i]!.value && was[i]!.glide === is[i]!.glide) i++;
      if (i === was.length && i === is.length) continue;
      const from = Math.min(was[i]?.time ?? Infinity, is[i]?.time ?? Infinity);
      while (i > 0 && is[i - 1]!.time >= from) i--; // of the same time: they are written again with the rest
      out.push({ voice: Math.floor(lane / OUTPUTS.length), output: OUTPUTS[lane % OUTPUTS.length]!, from, changes: is.slice(i) });
    }
    return out;
  }
}
