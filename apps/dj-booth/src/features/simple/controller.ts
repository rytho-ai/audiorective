// features/simple/controller.ts: what the Simple layout adds on top of the engine: the 16-bar blend, the bass swap, and the readings the
// view shows (is the match good, what to do next, where the next drop is). It lives outside the view, so a blend keeps running when the
// layout is switched. Everything it changes goes through commands (`xfader.set`, `deck.X.eq`), the same ids a key or a tool calls.
import type { App } from "../../core/app";
import { settings } from "../../core/settings";
import { crossfadeGains } from "../../engine/crossfader";
import type { TrackKey } from "../../engine/key";
import { beatAt, gridOf, gridBpm, timeOfBeat } from "../../engine/grid";
import { KILL_DB } from "../../engine/strip";
import type { DeckCtl } from "../../state/deckctl";
import type { TrackEntry } from "../../state/tracks";

const BLEND_BARS = 16;
const cut = (c: DeckCtl) => c.strip.params.low.value <= KILL_DB + 0.5;

export class SimpleController {
  /** a blend in progress: crossfader goes from `from` to `to` over `dur` context seconds starting at `start` */
  blend: { from: number; to: number; start: number; dur: number; last: number } | null = null;
  /** decks whose bass this layout cut (given back when a new song is loaded there) */
  private cutByUs = new Set<"A" | "B">();
  private drops = new Map<string, { rev: number; id: string; bars: number[] }>();

  constructor(private readonly app: App) {}

  start() {
    this.app.onFrame(() => this.step());
    for (const c of this.app.decks) {
      c.track.subscribe(() => {
        if (this.cutByUs.delete(c.id) && cut(c)) this.setBass(c, true);
      });
    }
  }

  private xfade(position: number) {
    this.app.commands.run("xfader.set", "down", { position });
  }

  // ---------- blend
  /** the deck the next move brings in: B at the start; after a move reaches its end the other deck is next */
  private heading: "A" | "B" = "B";
  /** the deck the crossfader is heading towards */
  get incoming(): DeckCtl {
    return this.app[this.heading];
  }
  get outgoing(): DeckCtl {
    return this.app.other(this.incoming);
  }
  /** how far the fade has gone towards the incoming deck, 0..1 */
  get progress(): number {
    const p = this.app.engine.xf.pos;
    return this.incoming.id === "B" ? p : 1 - p;
  }
  blendBars(): number {
    return (BLEND_BARS * 4 * 60) / Math.max(40, this.app.masterBpm());
  }
  toggleBlend() {
    const app = this.app;
    if (this.blend) {
      this.blend = null;
      return;
    }
    // a blend heads for the side the crossfader is away from, so it also works when B is the deck on air (the mixing coach relies on it)
    if (app.engine.xf.pos < 0.45) this.heading = "B";
    else if (app.engine.xf.pos > 0.55) this.heading = "A";
    const to = this.incoming.id === "B" ? 1 : 0;
    const inc = this.incoming;
    if (!inc.track.value || !this.outgoing.track.value) return app.notify("simple.notice.blendNeedsTwo");
    if (!inc.deck.cells.playing.value) return app.notify("simple.notice.blendNeedsPlaying", { deck: inc.id });
    const from = app.engine.xf.pos;
    this.blend = { from, to, start: app.ctx.currentTime, dur: this.blendBars() * (Math.abs(to - from) || 1), last: from };
  }
  /** notice when a move reaches its end (the crossfader is all the way on the deck being brought in) */
  private track() {
    const pos = this.app.engine.xf.pos;
    const at = pos >= 0.98 ? "B" : pos <= 0.02 ? "A" : null;
    if (at && at === this.heading) this.heading = this.outgoing.id;
  }
  private step() {
    this.track();
    const b = this.blend;
    if (!b) return;
    const xf = this.app.engine.xf;
    // someone else moved the crossfader (the slider, a key, a tool): the blend lets go
    if (Math.abs(xf.pos - b.last) > 0.004) {
      this.blend = null;
      return;
    }
    const p = Math.min(1, (this.app.ctx.currentTime - b.start) / b.dur);
    b.last = b.from + (b.to - b.from) * p;
    this.xfade(b.last);
    if (p >= 1) this.blend = null;
  }
  /** bars of the blend still to go, rounded up */
  barsLeft(): number {
    const b = this.blend;
    if (!b) return BLEND_BARS;
    const p = (this.app.ctx.currentTime - b.start) / b.dur;
    return Math.max(0, Math.ceil(BLEND_BARS * (1 - p)));
  }

  // ---------- bass
  private setBass(c: DeckCtl, on: boolean) {
    this.app.commands.run(`deck.${c.id}.eq`, "down", { band: "low", db: on ? 0 : KILL_DB });
  }
  /** which deck's bass is playing alone: "A" / "B", or "both" / "none" when it is not a clean swap */
  bassOn(): "A" | "B" | "both" | "none" {
    const a = !cut(this.app.A);
    const b = !cut(this.app.B);
    return a && b ? "both" : a ? "A" : b ? "B" : "none";
  }
  swapBass() {
    const app = this.app;
    const on = this.bassOn();
    // from "both" or "none" the bass goes to the deck the crossfader is nearer to; from a clean state it moves to the other deck
    const to: "A" | "B" = on === "A" ? "B" : on === "B" ? "A" : app.engine.xf.pos < 0.5 ? "A" : "B";
    const other = app.other(app[to]);
    this.setBass(app[to], true);
    this.setBass(other, false);
    this.cutByUs.add(other.id);
    this.cutByUs.delete(to);
  }

  // ---------- echo (one deck's send)
  echoOn(id: "A" | "B"): boolean {
    const s = this.app.engine.fx.state;
    return s.on && s.kind === "echo" && s.target.size === 1 && s.target.has(id);
  }
  toggleEcho(id: "A" | "B") {
    const s = this.app.engine.fx.state;
    if (this.echoOn(id)) s.on = false;
    else {
      s.kind = "echo";
      s.beats = 1;
      s.target = new Set([id]);
      s.on = true;
    }
    this.app.refreshFx();
  }

  // ---------- readings
  /** how well the two decks match: tempo (effective BPM) and beats (bar phase read at the same context time) */
  match(): { state: "none" | "tempo" | "phase" | "ok"; a: number; b: number } {
    const { A, B } = this.app;
    const a = A.effectiveBpm;
    const b = B.effectiveBpm;
    if (a === null || b === null) return { state: "none", a: a ?? 0, b: b ?? 0 };
    let r = a / b;
    for (const c of [r * 2, r / 2]) if (Math.abs(c - 1) < Math.abs(r - 1)) r = c;
    if (Math.abs(r - 1) > 0.004) return { state: "tempo", a, b };
    const pa = A.phase();
    const pb = B.phase();
    if (pa === null || pb === null) return { state: "tempo", a, b };
    let d = Math.abs(pa - pb);
    d = Math.min(d, 4 - d);
    // within a fifth of a beat counts as lined up (about 100 ms at 120 BPM)
    return { state: d < 0.2 ? "ok" : "phase", a, b };
  }
  /** loudness each deck gets from the crossfader, 0..1, and whether that deck is making sound at all */
  heard(): { a: number; b: number; aOn: boolean; bOn: boolean } {
    const xf = this.app.engine.xf;
    const g = crossfadeGains(xf.pos, xf.curve);
    return { a: g.a, b: g.b, aOn: this.app.A.deck.cells.playing.value, bOn: this.app.B.deck.cells.playing.value };
  }
  /** bars (counted from the first downbeat) where the track gets clearly louder than the 4 bars before: a drop */
  private dropBars(c: DeckCtl): number[] {
    const id = c.track.value?.id ?? "";
    const rev = c.revision.value;
    const hit = this.drops.get(c.id);
    if (hit && hit.rev === rev && hit.id === id) return hit.bars;
    const g = c.grid;
    const pk = c.peaks;
    const dur = c.deck.duration;
    const bars: number[] = [];
    if (g && pk && dur) {
      const bin = dur / pk.coarse.rms.length;
      const barSec = g.period * g.beatsPerBar;
      const t0 = timeOfBeat(g, c.firstDownbeat);
      const n = Math.floor((dur - t0) / barSec);
      const e: number[] = [];
      for (let k = 0; k < n; k++) {
        const lo = Math.floor((t0 + k * barSec) / bin);
        const hi = Math.max(lo + 1, Math.floor((t0 + (k + 1) * barSec) / bin));
        let s = 0;
        for (let i = lo; i < hi && i < pk.coarse.rms.length; i++) s += pk.coarse.rms[i]!;
        e.push(s / (hi - lo));
      }
      const mean = (a: number, b: number) => e.slice(a, b).reduce((x, y) => x + y, 0) / Math.max(1, b - a);
      const loud = mean(0, e.length);
      for (let k = 4; k < n - 1; k++) {
        const before = mean(k - 4, k);
        if (mean(k, k + 2) > before * 1.5 && mean(k, k + 2) > loud * 0.8) {
          bars.push(k);
          k += 7;
        }
      }
    }
    this.drops.set(c.id, { rev, id, bars });
    return bars;
  }
  /** the line under a deck's waveform: where the next drop, phrase or the end is, from the grid and the loudness of the audio */
  coming(c: DeckCtl, pos: number): { key: string; params?: Record<string, number> } | null {
    const g = c.grid;
    const dur = c.deck.duration;
    if (!c.track.value || !g || !dur) return null;
    const bpb = g.beatsPerBar;
    const bar = Math.floor((beatAt(g, pos) - c.firstDownbeat) / bpb);
    const left = Math.floor((dur - pos) / (g.period * bpb));
    const drop = this.dropBars(c).find((k) => k > bar);
    if (drop !== undefined && drop - bar <= 32) return { key: "simple.coming.drop", params: { n: drop - bar } };
    if (left <= 16) return { key: "simple.coming.end", params: { n: Math.max(0, left) } };
    const toPhrase = 16 - (((bar % 16) + 16) % 16);
    return { key: "simple.coming.phrase", params: { n: toPhrase } };
  }
  barNumber(c: DeckCtl, pos: number): number | null {
    const g = c.grid;
    if (!g) return null;
    return Math.max(1, Math.floor((beatAt(g, pos) - c.firstDownbeat) / g.beatsPerBar) + 1);
  }

  // ---------- Up next
  /** BPM of a library track the analyser has seen, or null */
  knownBpm(e: TrackEntry): number | null {
    const hit = this.app.beats.cache.get(e.id, this.app.beats.variant);
    const g = hit ? gridOf(hit.raw) : null;
    return g ? gridBpm(g) : null;
  }
  /** the key of a library track the analyser has seen, or null */
  knownKey(e: TrackEntry): TrackKey | null {
    return this.app.beats.cache.get(e.id, this.app.beats.variant)?.key ?? null;
  }
  /** the tempo the next song is judged against: the deck being heard, else any loaded deck */
  referenceBpm(): number | null {
    const { A, B } = this.app;
    const heard = [A, B].filter((c) => c.deck.cells.playing.value && c.effectiveBpm !== null);
    const m = this.app.masterDeck();
    const pick = (m && heard.includes(m) ? m : heard[0]) ?? [A, B].find((c) => c.effectiveBpm !== null);
    return pick?.effectiveBpm ?? null;
  }
  /** "easy" within about 6 %, "faster" / "slower" within the fader range plus a margin, else "jump"; null when the BPM is not known yet */
  fit(bpm: number | null, ref: number | null): { kind: "easy" | "faster" | "slower" | "jump" | "unknown"; diff: number } {
    if (bpm === null || ref === null) return { kind: "unknown", diff: Infinity };
    let r = bpm / ref;
    for (const c of [r * 2, r / 2]) if (Math.abs(c - 1) < Math.abs(r - 1)) r = c;
    const d = Math.abs(r - 1);
    const range = settings.tempoRange.value;
    const kind = d <= 0.06 ? "easy" : d <= range * 2.5 ? (r > 1 ? "faster" : "slower") : "jump";
    return { kind, diff: d };
  }
}

const controllers = new WeakMap<App, SimpleController>();
export function controllerFor(app: App): SimpleController {
  let c = controllers.get(app);
  if (!c) controllers.set(app, (c = new SimpleController(app)));
  return c;
}
