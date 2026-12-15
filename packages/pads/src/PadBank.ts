import {
  AudioProcessor,
  assertSound,
  batch,
  cell,
  playSound,
  readonlyCell,
  untracked,
  type Cell,
  type Param,
  type PlayOptions,
  type ReadonlyCell,
  type SchedulableParam,
  type Sound,
  type Voice,
} from "@audiorective/core";

export type PadSpec = Readonly<{
  /** Nonempty and unique within the bank. */
  id: string;
  /** A decoded sample or a sound factory. */
  sound: Sound;
  /** A hit cuts every sounding voice of the pads in the same group (its own pad included) with the bank's `release` fade. Pads without a group layer freely. */
  group?: string;
  /** Buffers only: the pad's hits repeat the buffer (or `loopStart`..`loopEnd`) until stopped, choked or `duration` is over, and count in `cells.playing` the whole time. A hit's own `loop` option overrides it. Default false. */
  loop?: boolean;
  /** Seconds into the buffer where each repeat begins, with `loop`. Default 0. */
  loopStart?: number;
  /** Seconds into the buffer where each repeat ends, with `loop`. Default the end of the buffer. */
  loopEnd?: number;
}>;

/** What `configure` changes on a pad. A key left out keeps the pad's value; a key set to `undefined` (or `null` for `group`) clears it. */
export type PadSettings = Readonly<{
  /** The choke group, or `null`/`undefined` to take the pad out of its group. */
  group?: string | null;
  loop?: boolean;
  loopStart?: number;
  loopEnd?: number;
}>;

export type PadBankOptions = Readonly<{
  /**
   * Start value of `params.voices`: at most this many hits sound at once (a positive integer). Default unlimited.
   * A hit that would be the `voices + 1`-th takes the oldest sounding hit (the one that starts first) at its own start time, with the `release` fade, through the same gate as choke.
   * A hit queued ahead takes its voice when it begins, not when it is queued, and stopping it before it starts retracts the take.
   * A hit already cut by a choke or a stop is not taken again.
   * A hit whose sound ends on its own before a take is dropped from the count, which retracts a take that is no longer needed.
   * `params.voices` can change at run time: lowering it fades the oldest sounding hits from now on, raising it takes nothing back, and `Infinity` means no cap.
   * With a cap, `cells.activeVoices` and `cells.playing` leave out a hit from the moment it starts to fade, so `activeVoices` never exceeds `voices`. Without a cap, a fading hit counts until its fade ends.
   */
  voices?: number;
  /** Start value of `params.release`: seconds of fade-out applied when a voice is cut, taken or stopped; `params.release.value = seconds` changes it live and applies to voices released afterwards. Default 0.005. */
  release?: number;
  /** Aborting the signal calls `dispose()`. */
  signal?: AbortSignal;
}>;

type Hit = {
  pad: PadSpec;
  /** The pad's choke group when the hit was triggered; `configure` does not change it. */
  group: string | undefined;
  when: number;
  order: number;
  gate: GainNode;
  voice: Voice;
  state: Cell<boolean>;
  /** False while the hit is scheduled ahead; the sounding count and `cells.playing` skip it until its start time. */
  begun: Cell<boolean>;
  /** Time the gate starts closing: the earliest of a later same-group hit and the hit's own scheduled stop. */
  chokeAt: number;
  /** Committed gate endpoint; later edits cannot restart an audible release. */
  chokeEnd: number;
  /** Scheduled stop time from `voice.stop(when)`; Infinity when the hit has none. */
  stopAt: number;
  /** Time a later hit takes this voice under the `voices` cap; Infinity when none. */
  stealAt: number;
  /** True once the steal has been added to `cells.stolen`. */
  counted: boolean;
  done: boolean;
};

/**
 * Named pads that each play their own sound, with choke groups and an optional voice cap. The caller owns the AudioContext and routing:
 * its output is not connected, `pads.connect(context.destination)`. An `OfflineAudioContext` works.
 * Each pad plays a `Sound` (a note name, a buffer or a sound factory). Use it instead of core `Sampler` when a sequencer can edit or cancel a hit after the Clock has scheduled it, or when a future closed-hat hit must choke an open-hat hit only if that closed hit still exists.
 * Both take the same `Sound` and `PlayOptions`.
 *
 * Choke: a hit in a choke group cuts every sounding voice of the pads in the same `group`, its own pad included, with the `release` fade, at its own native audio start time, even if it was scheduled first. Pads without a `group` layer freely. A committed choke whose deadline has arrived keeps its fade and cannot be undone; cancelling a hit before the deadline retracts its pending choke.
 *
 * `volume` scales only the bank `output`; a routed pad bypasses it. `cells.activeVoices` counts sounding voices (a hit scheduled ahead joins at its start time).
 * `cells.playing` lists the ids of pads with a sounding voice, in pad order. `cells.pads` lists the current pad specs and changes on `assign` and `configure`.
 * `cells.stolen` counts the takes the voice cap has made, a number that only grows; a retracted take never shows.
 * For Clock-owned sequenced hits, wrap the voice as a `CancellableEvent` and pass it to `window.own(event, when)`, then call `clock.refresh()` after pattern edits. Manual hits stay unregistered.
 * Aborting `options.signal` calls `dispose()`.
 *
 * A native gain gate carries future choke so stopping the incoming hit before it starts can retract it.
 * Each pad feeds the bank `output` through its own gain; `routePad` redirects that gain, so pads in one choke group can have separate effects.
 */
export class PadBank extends AudioProcessor<
  { volume: SchedulableParam; release: Param<number>; voices: Param<number> },
  {
    activeVoices: ReadonlyCell<number>;
    pads: ReadonlyCell<readonly PadSpec[]>;
    playing: ReadonlyCell<readonly string[]>;
    stolen: ReadonlyCell<number>;
  }
> {
  private readonly outputNode: GainNode;
  /** One bank-owned gain per pad: every hit of the pad feeds it, and it feeds `output` unless routed elsewhere. */
  private readonly padNodes = new Map<string, GainNode>();
  private readonly activeStore: Cell<number>;
  private readonly playingStore: Cell<readonly string[]>;
  private readonly stolenStore: Cell<number>;
  /** The only store of pad specs; `cells.pads` is its read-only view. */
  private readonly padStore: Cell<readonly PadSpec[]>;
  private readonly hits = new Set<Hit>();
  private readonly abortSignal: AbortSignal | undefined;
  private readonly onAbort = () => this.dispose();
  private nextOrder = 0;
  private cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(context: BaseAudioContext, pads: readonly PadSpec[], options: PadBankOptions = {}) {
    if (options.voices !== undefined && !(Number.isInteger(options.voices) && options.voices >= 1))
      throw new TypeError("Pad Bank voices must be a positive integer.");
    const ids = new Set<string>();
    for (const pad of pads) {
      if (!pad.id || ids.has(pad.id)) throw new TypeError("Pad Bank pad IDs must be nonempty and unique.");
      assertSound(pad.sound);
      ids.add(pad.id);
    }
    const output = new GainNode(context);
    const active = cell(0);
    const playing = cell<readonly string[]>([]);
    const stolen = cell(0);
    const store = cell<readonly PadSpec[]>(Object.freeze(pads.map((pad) => Object.freeze({ ...pad }))));
    super(context, ({ param }) => ({
      params: {
        volume: param({ default: 1, bind: output.gain }),
        release: param({ default: Math.max(0, options.release ?? 0.005), min: 0 }),
        voices: param({ default: options.voices ?? Infinity, min: 1 }),
      },
      cells: { activeVoices: readonlyCell(active), pads: readonlyCell(store), playing: readonlyCell(playing), stolen: readonlyCell(stolen) },
    }));
    this.outputNode = output;
    for (const pad of pads) {
      const node = new GainNode(context);
      node.connect(output);
      this.padNodes.set(pad.id, node);
    }
    this.activeStore = active;
    this.playingStore = playing;
    this.stolenStore = stolen;
    this.padStore = store;
    this.abortSignal = options.signal;
    if (this.abortSignal) {
      if (this.abortSignal.aborted) this.dispose();
      else this.abortSignal.addEventListener("abort", this.onAbort, { once: true });
    }
    // A new cap applies to voices already sounding: the oldest beyond it fade out now.
    let first = true;
    this.effect(() => {
      void this.params.voices.value;
      if (first || this.disposed) return;
      untracked(() => {
        this.settle();
        this.rebuild();
        this.publish();
      });
    });
    first = false;
  }

  override get output(): GainNode {
    return this.outputNode;
  }

  private pad(id: string): PadSpec | undefined {
    return untracked(() => this.padStore.value).find((pad) => pad.id === id);
  }

  private assertAlive(): void {
    if (this.disposed) throw new DOMException("PadBank is disposed.", "InvalidStateError");
  }

  /** Seconds a hit fades out when released, read when it is released. */
  private get release(): number {
    return Math.max(
      0,
      untracked(() => this.params.release.value),
    );
  }

  /** The `voices` cap in force: a positive integer, or Infinity. */
  private get cap(): number {
    const value = untracked(() => this.params.voices.value);
    return Number.isNaN(value) ? Infinity : Math.max(1, Math.floor(value));
  }

  /** Add a steal that has taken effect to `cells.stolen`, once. */
  private countSteal(hit: Hit, now: number): void {
    if (hit.counted || hit.stealAt > now) return;
    hit.counted = true;
    this.stolenStore.value = untracked(() => this.stolenStore.value) + 1;
  }

  /**
   * Commit the sounding-hit count and pad ids together; a hit scheduled ahead counts from its start time.
   * Under a `voices` cap a hit that has begun to fade out (cut, stolen or stopped) no longer counts, so the count never exceeds the cap.
   */
  private publish(): void {
    const now = this.context.currentTime;
    const capped = Number.isFinite(this.cap);
    batch(() => {
      for (const hit of this.hits) this.countSteal(hit, now);
    });
    const sounding = [...this.hits].filter((hit) => untracked(() => hit.begun.value) && !(capped && hit.chokeAt <= now));
    const ids = new Set(sounding.map((hit) => hit.pad.id));
    const playing = untracked(() => this.padStore.value)
      .map((pad) => pad.id)
      .filter((id) => ids.has(id));
    batch(() => {
      this.activeStore.value = sounding.length;
      const current = untracked(() => this.playingStore.value);
      if (current.length !== playing.length || current.some((id, index) => id !== playing[index])) this.playingStore.value = playing;
    });
  }

  private finish(hit: Hit): void {
    if (hit.done) return;
    hit.done = true;
    this.hits.delete(hit);
    hit.voice.stop();
    batch(() => {
      this.countSteal(hit, this.context.currentTime);
      hit.state.value = false;
      hit.begun.value = false;
      this.publish();
    });
  }

  /** Retire every hit whose gate has finished closing. */
  private settle(): void {
    const now = this.context.currentTime;
    for (const hit of [...this.hits]) if (hit.chokeEnd <= now) this.finish(hit);
  }

  /**
   * Recompute every uncommitted hit's cut time (its own stop, a later same-group hit, a steal under the `voices` cap) and rewrite the gates.
   * A hit whose cut time has passed is committed and keeps it.
   */
  private rebuild(): void {
    if (this.cleanupTimer !== undefined) clearTimeout(this.cleanupTimer);
    this.cleanupTimer = undefined;
    const now = this.context.currentTime;
    const open = new Set([...this.hits].filter((hit) => hit.chokeAt > now));
    for (const hit of open) {
      let chokeAt = hit.stopAt;
      if (hit.group !== undefined) {
        for (const incoming of this.hits) {
          if (incoming.group !== hit.group) continue;
          if (incoming.when > hit.when || (incoming.when === hit.when && incoming.order > hit.order)) {
            chokeAt = Math.min(chokeAt, incoming.when);
          }
        }
      }
      hit.chokeAt = chokeAt;
      hit.stealAt = Infinity;
    }
    // Voice cap: walking hits in start order, one that starts above the cap takes the oldest voice still sounding at its start time.
    // A hit counts as sounding until its cut time, so a hit choked or stopped before then is never stolen, and a steal retracts with its taker.
    const cap = this.cap;
    if (Number.isFinite(cap)) {
      const order = [...this.hits].sort((a, b) => a.when - b.when || a.order - b.order);
      for (const [index, taker] of order.entries()) {
        if (taker.chokeAt <= taker.when) continue;
        const sounding = order.slice(0, index).filter((hit) => hit.chokeAt > taker.when);
        // A voice that already began to fade keeps its fade: it counts as sounding but is not taken again.
        for (const victim of sounding.filter((hit) => open.has(hit)).slice(0, Math.max(0, sounding.length + 1 - cap))) {
          victim.chokeAt = taker.when;
          victim.stealAt = taker.when;
        }
      }
    }
    let nextRetire = Infinity;
    let nextCut = Infinity;
    for (const hit of this.hits) {
      const chokeAt = hit.chokeAt;
      if (chokeAt <= now && !open.has(hit)) {
        nextRetire = Math.min(nextRetire, hit.chokeEnd);
        continue;
      }
      hit.chokeEnd = Number.isFinite(chokeAt) ? Math.max(now, chokeAt) + this.release : Infinity;
      const gain = hit.gate.gain;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(1, now);
      if (Number.isFinite(chokeAt)) {
        const start = Math.max(now, chokeAt);
        gain.setValueAtTime(1, start);
        gain.linearRampToValueAtTime(0, hit.chokeEnd);
        nextRetire = Math.min(nextRetire, hit.chokeEnd);
        if (chokeAt > now) nextCut = Math.min(nextCut, chokeAt);
      }
    }
    // The timer only retires silent nodes and, under a cap, updates the count when a voice starts to fade. The gain events above schedule the actual fade.
    const next = Number.isFinite(cap) ? Math.min(nextRetire, nextCut) : nextRetire;
    if (Number.isFinite(next)) {
      this.cleanupTimer = setTimeout(
        () => {
          this.cleanupTimer = undefined;
          this.settle();
          this.rebuild();
          this.publish();
        },
        Math.max(1, Math.ceil((next - now) * 1000) + 1),
      );
    }
  }

  private stopHit(hit: Hit, when: number | undefined): void {
    if (hit.done) return;
    this.settle();
    const now = this.context.currentTime;
    if (hit.done || hit.chokeAt <= now) return;
    const at = Math.max(when ?? now, now);
    if (at <= now || at <= hit.when) {
      this.finish(hit);
    } else {
      hit.stopAt = at;
    }
    this.rebuild();
  }

  /**
   * Play pad `id` once. Returns the voice, or null for an unknown id.
   * Options are `velocity` (clamped to 0..1, applied once), `when` (a past time plays now), `pitch` (semitones: a buffer follows it as playback rate, a factory reads `hit.pitch`), `offset`, `duration`, `loop`, `loopStart` and `loopEnd`.
   * A hit is held until its sound ends or the voice is stopped: a buffer plays to its end, a factory returns its own `duration` or sounds until `stop`.
   * Non-finite values throw the `Sound hit needs ...` errors.
   * A hit's own `loop`, `loopStart` and `loopEnd` override the pad's. With `loop`, `duration` is how long the loop is held before its release. A looping hit counts in `cells.activeVoices` and `cells.playing` until it is released. A factory or note-name pad ignores `loop`.
   * The returned voice's `stop()` with no time or a past time releases it now; `stop(when)` schedules the release and is retractable like choke. A later `stop(when)` replaces an earlier pending one, and a stop after release has begun does nothing. Stopping a hit before it starts drops it and removes its choke.
   * A hit in a choke group fades out every sounding voice of the group at its own start time; stopping it before it starts retracts that.
   */
  trigger(id: string, options: PlayOptions = {}): Voice | null {
    this.assertAlive();
    const pad = this.pad(id);
    if (!pad) return null;
    this.settle();
    const at = Math.max(options.when ?? this.context.currentTime, this.context.currentTime);
    const gate = new GainNode(this.context);
    gate.connect(this.padNodes.get(pad.id)!);
    let voice: Voice;
    try {
      voice = playSound(
        this.context,
        pad.sound,
        gate,
        { when: at, velocity: options.velocity ?? 1, pitch: options.pitch ?? 0, duration: options.duration ?? Infinity },
        {
          release: () => this.release,
          offset: options.offset,
          span: options.duration,
          loop: options.loop ?? pad.loop,
          loopStart: options.loopStart ?? pad.loopStart,
          loopEnd: options.loopEnd ?? pad.loopEnd,
          onFree: () => gate.disconnect(),
        },
      );
    } catch (error) {
      gate.disconnect();
      throw error;
    }
    const state = cell(true);
    const begun = cell(untracked(() => voice.started.value));
    const created: Hit = {
      pad,
      group: pad.group,
      when: at,
      order: ++this.nextOrder,
      gate,
      voice,
      state,
      begun,
      chokeAt: Infinity,
      chokeEnd: Infinity,
      stopAt: Infinity,
      stealAt: Infinity,
      counted: false,
      done: false,
    };
    this.hits.add(created);
    voice.started.subscribe((started) => {
      if (!started || created.done) return;
      batch(() => {
        begun.value = true;
        this.publish();
      });
    });
    voice.playing.subscribe((playing) => {
      if (playing || created.done) return;
      this.settle();
      this.finish(created);
      this.rebuild();
    });
    this.rebuild();
    this.publish();
    const view = readonlyCell(state);
    return {
      note: null,
      when: at,
      playing: view,
      started: readonlyCell(begun),
      stop: (when) => this.stopHit(created, when),
    };
  }

  /**
   * Send one pad's sound to `destination` instead of the bank `output`, or back to it with `null`.
   * Choke still works across pads routed apart, because it acts on each hit's gate before the routing, so two pads in one group can feed different effects and still cut each other.
   * The caller owns `destination`; the bank only adds and removes its own edge into it, and `dispose()` leaves the destination connected to the rest of your graph. Unknown pad IDs throw.
   */
  routePad(id: string, destination: AudioNode | null): void {
    this.assertAlive();
    const node = this.padNodes.get(id);
    if (!node) throw new RangeError("Unknown pad.");
    node.disconnect();
    node.connect(destination ?? this.outputNode);
  }

  /**
   * Change a pad's choke group or loop settings for the hits triggered from now on; a key left out keeps its value,
   * and `group: null` or `undefined` (also `loop`, `loopStart`, `loopEnd` set to `undefined`) clears it.
   * A hit already triggered keeps the group it had, so a choke compares each hit's own group: a sounding hit of a pad that has since left the group is still cut by a later hit of the group, and a hit triggered before the pad joined a group is not.
   * Use it for mute groups a player edits at run time instead of keeping your own list of live voices. Updates `cells.pads`. Unknown pad IDs throw.
   */
  configure(id: string, settings: PadSettings): void {
    this.assertAlive();
    const pad = this.pad(id);
    if (!pad) throw new RangeError("Unknown pad.");
    const next: Record<string, unknown> = { ...pad };
    for (const key of ["group", "loop", "loopStart", "loopEnd"] as const) {
      if (!(key in settings)) continue;
      const value = settings[key];
      if (value === undefined || value === null) delete next[key];
      else next[key] = value;
    }
    if (typeof next.group === "string" ? !next.group : next.group !== undefined) throw new TypeError("Pad Bank group must be a nonempty string.");
    this.padStore.value = Object.freeze(untracked(() => this.padStore.value).map((item) => (item === pad ? Object.freeze(next as PadSpec) : item)));
  }

  /** Replace a pad's sound; its current and future hits are released and their future choke is retracted. */
  assign(id: string, sound: Sound): void {
    this.assertAlive();
    const pad = this.pad(id);
    if (!pad) throw new RangeError("Unknown pad.");
    assertSound(sound);
    this.settle();
    for (const hit of [...this.hits]) if (hit.pad.id === id) this.finish(hit);
    this.padStore.value = Object.freeze(untracked(() => this.padStore.value).map((item) => (item === pad ? Object.freeze({ ...pad, sound }) : item)));
    this.rebuild();
  }

  /** Release every voice at `when` (default now). */
  stopAll(when?: number): void {
    for (const hit of [...this.hits]) this.stopHit(hit, when);
    this.publish();
  }

  override dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortSignal?.removeEventListener("abort", this.onAbort);
    for (const hit of [...this.hits]) this.finish(hit);
    if (this.cleanupTimer !== undefined) clearTimeout(this.cleanupTimer);
    this.cleanupTimer = undefined;
    for (const node of this.padNodes.values()) node.disconnect();
    this.padNodes.clear();
    this.outputNode.disconnect();
    super.dispose();
  }
}
