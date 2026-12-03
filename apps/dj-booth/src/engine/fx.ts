// engine/fx.ts: one beat-synced effect unit on a send / return, fed from deck A, deck B and / or the master.
// Echo: PingPongDelay with delayTime = beats * 60 / master BPM (re-applied on every tempo move; no package follows a tempo).
// Reverb: fixed decay (not automatable). Sweep: a band-pass whose centre an LFO moves once per 4 beats.
import { Filter, PingPongDelay, Reverb, SendBus, type Channel } from "@audiorective/effects";
import type { GraphEdge } from "@audiorective/core";
import type { Strip } from "./strip";

export type FxKind = "echo" | "reverb" | "sweep";
export type FxTarget = "A" | "B" | "M";

export interface FxUnit {
  /** state the UI reads; change it, then call `apply(masterBpm)` */
  /** `level` is each source's own send amount (0..1), kept on the `Send` that `Channel.send()` returns */
  state: { kind: FxKind; on: boolean; wet: number; beats: number; target: Set<FxTarget>; level: Record<FxTarget, number> };
  apply(bpm: number): void;
  readonly echo: PingPongDelay;
  /** audio node the effect returns to (connect it into the limiter) */
  readonly out: GainNode;
  nodes: AudioNode[];
}

export function createFx(ctx: BaseAudioContext, stripA: Strip, stripB: Strip, master: Channel) {
  const bus = new SendBus(ctx);
  bus.define("fx");
  const echo = new PingPongDelay(ctx, { delayTime: 0.5, feedback: 0.45, maxDelay: 3, wet: 1 });
  const reverb = new Reverb(ctx, { decay: 2.5, preDelay: 0.02, wet: 1 });
  const sweep = new Filter(ctx, { type: "bandpass", frequency: 1200, Q: 6, wet: 1 });
  const selEcho = new GainNode(ctx, { gain: 1 });
  const selReverb = new GainNode(ctx, { gain: 0 });
  const selSweep = new GainNode(ctx, { gain: 0 });
  const out = new GainNode(ctx, { gain: 0 });
  const lfo = new OscillatorNode(ctx, { frequency: 0.25 });
  const lfoDepth = new GainNode(ctx, { gain: 1000 });
  lfo.connect(lfoDepth);
  lfo.start();
  const sendA = stripA.channel.send(bus, "fx", 1);
  const sendB = stripB.channel.send(bus, "fx", 1);
  const sendM = master.send(bus, "fx", 1);
  for (const s of [sendA, sendB, sendM]) s.params.enabled.value = false;
  const state: FxUnit["state"] = { kind: "echo", on: false, wet: 0.5, beats: 1, target: new Set<FxTarget>(["M"]), level: { A: 1, B: 1, M: 1 } };

  const graph: GraphEdge[] = [
    [bus.receive("fx"), selEcho],
    [bus.receive("fx"), selReverb],
    [bus.receive("fx"), selSweep],
    [selEcho, echo],
    [selReverb, reverb],
    [selSweep, sweep],
    [lfoDepth, sweep.params.frequency],
    [echo, out],
    [reverb, out],
    [sweep, out],
  ];
  return {
    graph,
    unit: {
      state,
      echo,
      out,
      nodes: [],
      apply(bpm: number) {
        const t = ctx.currentTime;
        selEcho.gain.setTargetAtTime(state.kind === "echo" ? 1 : 0, t, 0.01);
        selReverb.gain.setTargetAtTime(state.kind === "reverb" ? 1 : 0, t, 0.01);
        selSweep.gain.setTargetAtTime(state.kind === "sweep" ? 1 : 0, t, 0.01);
        out.gain.setTargetAtTime(state.on ? state.wet : 0, t, 0.01);
        sendA.params.enabled.value = state.on && state.target.has("A");
        sendB.params.enabled.value = state.on && state.target.has("B");
        sendM.params.enabled.value = state.on && state.target.has("M");
        sendA.params.gain.setTargetAtTime(state.level.A, t, 0.01);
        sendB.params.gain.setTargetAtTime(state.level.B, t, 0.01);
        sendM.params.gain.setTargetAtTime(state.level.M, t, 0.01);
        const beatSec = 60 / bpm;
        echo.params.delayTime.value = Math.min(3, state.beats * beatSec);
        lfo.frequency.setTargetAtTime(1 / (4 * state.beats * beatSec), t, 0.05);
      },
    } satisfies FxUnit,
  };
}
