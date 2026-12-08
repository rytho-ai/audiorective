import { cell, effect } from "@audiorective/core";
import type { PadBank } from "@audiorective/pads";
import { Channel, Ducker, EffectChain, SendBus, type Send } from "@audiorective/effects";
import { GlueComp, LoFi, makeBusEffects, type FxCtl, type FxUnit } from "./effects";

export type BusNo = 1 | 2 | 3 | 4;
export type Where = 0 | 1 | 2; // a pad's destination: DRY, BUS 1, BUS 2

/**
 * The four buses. Pads feed DRY, BUS 1 or BUS 2 (a `Channel` each, so mute and level come with it); BUS 1 and BUS 2 each hold the six effects in an
 * `EffectChain` with only the chosen one switched on; BUS 2 is followed by a `Ducker` keyed by a chosen pad; BUS 3 (glue) and BUS 4 (lo-fi) are master
 * effects. Routing, the DRY join, mute and the sidechain key are `Send` enables and `Channel` params, all smoothed by the library.
 */
export class Buses {
  readonly dry: Channel;
  readonly feed: [Channel, Channel];
  readonly out: [Channel, Channel];
  readonly units: [FxUnit[], FxUnit[]];
  readonly glue: GlueComp;
  readonly lofi: LoFi;
  readonly ducker: Ducker;
  /** the summing point after BUS 4 where a "post" DRY join and the master volume sit */
  readonly post: GainNode;

  readonly selected = cell<BusNo>(1);
  readonly routing = cell<"serial" | "parallel">("parallel");
  readonly dryJoin = cell<"pre" | "post">("pre");
  readonly muted: [ReturnType<typeof cell<boolean>>, ReturnType<typeof cell<boolean>>] = [cell(false), cell(false)];
  readonly fxIdx: [ReturnType<typeof cell<number>>, ReturnType<typeof cell<number>>] = [cell(0), cell(0)];
  readonly on: [
    ReturnType<typeof cell<boolean>>,
    ReturnType<typeof cell<boolean>>,
    ReturnType<typeof cell<boolean>>,
    ReturnType<typeof cell<boolean>>,
  ] = [cell(false), cell(false), cell(true), cell(false)];
  readonly keyPad = cell<string | null>("A-1");
  readonly duckOn = cell(true);
  readonly depth = cell(8); // dB
  readonly release = cell(0.12); // s
  readonly threshold = cell(-12); // dBFS of the key
  readonly tempo = cell(120);
  /** bumped on every change of a knob or a pad's destination, for the screens */
  readonly rev = cell(0);
  /** knob positions 0..1: [bus 1, bus 2][fx 0..5], then glue and lo-fi */
  readonly knobs: number[][][];
  private readonly where = new Map<string, Where>();
  readonly sendPost: Send;
  readonly send12: Send;
  private readonly keyCh: Channel;
  private readonly keySends: { dry: Send; b1: Send; b2: Send; duck: Send };

  constructor(
    ctx: BaseAudioContext,
    private readonly bank: PadBank,
    /** where the buses end: the master strip's input */
    master: AudioNode,
  ) {
    this.units = [makeBusEffects(ctx), makeBusEffects(ctx)];
    this.dry = new Channel(ctx);
    this.feed = [new Channel(ctx), new Channel(ctx)];
    this.out = [new Channel(ctx), new Channel(ctx)];
    this.glue = new GlueComp(ctx);
    this.lofi = new LoFi(ctx, { bypass: true });
    this.ducker = new Ducker(ctx, { depth: 8, attack: 0.003, release: 0.2, threshold: -30 });
    this.post = new GainNode(ctx);
    const chains = this.units.map((u) => new EffectChain(ctx, u));

    // BUS 1 and BUS 2: feed (mute) -> effects -> out
    this.feed[0].connect(chains[0]!);
    chains[0]!.connect(this.out[0]);
    this.feed[1].connect(chains[1]!);
    chains[1]!.connect(this.ducker);
    this.ducker.connect(this.out[1]);

    // routing: parallel sends both outs to BUS 3; serial sends BUS 1 on into BUS 2's feed
    const routeBus = new SendBus(ctx);
    routeBus.define("b1to2");
    const send12 = (this.send12 = this.out[0].send(routeBus, "b1to2", 1));
    routeBus.receive("b1to2").connect(this.feed[1]);
    this.out[0].connect(this.glue);
    this.out[1].connect(this.glue);

    // the DRY strip joins before BUS 3 (its main output) or after BUS 4 (a send)
    const dryBus = new SendBus(ctx);
    dryBus.define("post");
    const sendPost = (this.sendPost = this.dry.send(dryBus, "post", 1));
    dryBus.receive("post").connect(this.post);
    this.dry.connect(this.glue);

    this.glue.connect(this.lofi);
    this.lofi.connect(this.post);
    this.post.connect(master);

    // the sidechain key: the key pad's own strip, its output off, a send to wherever the pad is destined and one to the ducker
    this.keyCh = new Channel(ctx);
    this.keyCh.params.outputEnabled.value = false;
    const keyBus = new SendBus(ctx);
    for (const n of ["dry", "b1", "b2", "duck"]) keyBus.define(n);
    this.keySends = {
      dry: this.keyCh.send(keyBus, "dry", 1),
      b1: this.keyCh.send(keyBus, "b1", 1),
      b2: this.keyCh.send(keyBus, "b2", 1),
      duck: this.keyCh.send(keyBus, "duck", 1),
    };
    keyBus.receive("dry").connect(this.dry);
    keyBus.receive("b1").connect(this.feed[0]);
    keyBus.receive("b2").connect(this.feed[1]);
    keyBus.receive("duck").connect(this.ducker.keyInputs.sidechain);

    this.knobs = [
      [0, 1, 2, 3, 4, 5].map((f) => this.units[0][f]!.ctls.map((c) => c.def)),
      [0, 1, 2, 3, 4, 5].map((f) => this.units[1][f]!.ctls.map((c) => c.def)),
      [this.glue.ctls.map((c) => c.def)],
      [this.lofi.ctls.map((c) => c.def)],
    ];
    for (const b of [0, 1] as const) this.units[b].forEach((u, f) => this.applyAll(u, this.knobs[b]![f]!));
    this.applyAll(this.glue, this.knobs[2]![0]!);
    this.applyAll(this.lofi, this.knobs[3]![0]!);

    // the cells drive the graph
    effect(() => {
      const serial = this.routing.value === "serial";
      this.out[0].params.outputEnabled.value = !serial;
      send12.params.enabled.value = serial;
    });
    effect(() => {
      const post = this.dryJoin.value === "post";
      this.dry.params.outputEnabled.value = !post;
      sendPost.params.enabled.value = post;
    });
    effect(() => {
      this.feed[0].params.muted.value = this.muted[0].value;
      this.feed[1].params.muted.value = this.muted[1].value;
    });
    for (const b of [0, 1] as const) {
      effect(() => {
        const idx = this.fxIdx[b].value;
        const on = this.on[b].value;
        this.units[b].forEach((u, f) => {
          const want = on && f === idx;
          u.params.bypass.value = !want;
          u.engage?.(want);
        });
      });
    }
    effect(() => {
      this.glue.params.bypass.value = !this.on[2].value;
    });
    effect(() => {
      this.lofi.params.bypass.value = !this.on[3].value;
    });
    effect(() => {
      const bpm = this.tempo.value;
      for (const u of [...this.units[0], ...this.units[1]]) u.setTempo?.(bpm);
    });
    effect(() => {
      this.ducker.params.depth.value = this.depth.value;
      this.ducker.params.release.value = this.release.value;
      this.ducker.params.threshold.value = this.threshold.value;
      this.ducker.params.bypass.value = !this.duckOn.value;
    });
    effect(() => {
      const kp = this.keyPad.value;
      const w = kp ? this.destination(kp) : 0;
      this.rev.value;
      this.keySends.dry.params.enabled.value = w === 0;
      this.keySends.b1.params.enabled.value = w === 1;
      this.keySends.b2.params.enabled.value = w === 2;
    });
    // every pad starts on DRY
    for (const spec of bank.cells.pads.value) this.route(spec.id);
  }

  private applyAll(u: FxCtl, v: number[]) {
    u.ctls.forEach((c, i) => u.set(i as 0 | 1 | 2, c.map(v[i]!)));
  }

  /** where a pad is destined */
  destination(padId: string): Where {
    return this.where.get(padId) ?? 0;
  }
  /** point a pad's output at its destination strip (the key pad goes through the key strip) */
  private route(padId: string) {
    const w = this.destination(padId);
    const strip = padId === this.keyPad.value ? this.keyCh : w === 0 ? this.dry : this.feed[w - 1]!;
    this.bank.routePad(padId, strip.input);
  }
  /** every pad that is not on DRY, with its destination (a project saves this) */
  routes(): [string, Where][] {
    return [...this.where].filter(([, w]) => w !== 0);
  }
  setWhere(padId: string, w: Where) {
    if (this.destination(padId) === w && this.where.has(padId)) return;
    this.where.set(padId, w);
    this.route(padId);
    this.rev.value++;
  }
  cycleWhere(padId: string): Where {
    const w = ((this.destination(padId) + 1) % 3) as Where;
    this.setWhere(padId, w);
    return w;
  }
  setKeyPad(padId: string | null) {
    const old = this.keyPad.value;
    this.keyPad.value = padId;
    if (old) this.route(old);
    if (padId) this.route(padId);
  }

  // ---- effects and knobs ----
  /** the unit the knobs of a bus act on */
  unit(bus: BusNo = this.selected.value): FxUnit {
    return bus === 3 ? this.glue : bus === 4 ? this.lofi : this.units[bus - 1]![this.fxIdx[bus - 1]!.value]!;
  }
  private knobSet(bus: BusNo): number[] {
    return bus >= 3 ? this.knobs[bus - 1]![0]! : this.knobs[bus - 1]![this.fxIdx[bus - 1]!.value]!;
  }
  knobValues(bus: BusNo = this.selected.value): number[] {
    return this.knobSet(bus);
  }
  setKnob(i: 0 | 1 | 2, v: number, bus: BusNo = this.selected.value) {
    this.knobSet(bus)[i] = v;
    const u = this.unit(bus);
    u.set(i, u.ctls[i]!.map(v));
    this.rev.value++;
  }
  /** set one knob of any effect (not only the one shown): `bus` 1..4, `fx` 0..5 for BUS 1/2 (ignored for 3 and 4) */
  setKnobAt(bus: BusNo, fx: number, i: 0 | 1 | 2, v: number) {
    const u = bus >= 3 ? this.unit(bus) : this.units[bus - 1]![fx]!;
    (bus >= 3 ? this.knobs[bus - 1]![0]! : this.knobs[bus - 1]![fx]!)[i] = v;
    u.set(i, u.ctls[i]!.map(v));
    this.rev.value++;
  }
  /** an effect key: switch the selected bus's effect to it, or off when it is the one already on */
  press(f: number) {
    const b = (this.selected.value >= 3 ? 0 : this.selected.value - 1) as 0 | 1;
    if (this.selected.value >= 3) this.selected.value = 1;
    if (this.on[b].value && this.fxIdx[b].value === f) this.on[b].value = false;
    else {
      this.fxIdx[b].value = f;
      this.on[b].value = true;
    }
  }
  private grabbed: { b: 0 | 1; idx: number; on: boolean } | null = null;
  /** effect grab: the effect is on while the key is held; the bus goes back to what it was on release */
  grab(f: number, down: boolean) {
    if (down) {
      const b = (this.selected.value >= 3 ? 0 : this.selected.value - 1) as 0 | 1;
      if (this.selected.value >= 3) this.selected.value = 1;
      this.grabbed ??= { b, idx: this.fxIdx[b].value, on: this.on[b].value };
      this.fxIdx[b].value = f;
      this.on[b].value = true;
    } else if (this.grabbed) {
      const g = this.grabbed;
      this.grabbed = null;
      this.fxIdx[g.b].value = g.idx;
      this.on[g.b].value = g.on;
    }
  }
  toggleMute(bus: BusNo = this.selected.value) {
    if (bus > 2) return;
    this.muted[(bus - 1) as 0 | 1].value = !this.muted[(bus - 1) as 0 | 1].value;
  }
  toggleRouting() {
    this.routing.value = this.routing.value === "serial" ? "parallel" : "serial";
  }
  toggleDryJoin() {
    this.dryJoin.value = this.dryJoin.value === "pre" ? "post" : "pre";
  }
}
