import { createEngine, type Meter } from "@audiorective/core";
import { buildRig, loadRigWorklets, wireRig, type Rig } from "./rig";
import type { AmpOptions } from "./Amp";

export interface LiveEngine {
  context: AudioContext;
  app: ReturnType<typeof createEngine<{ rig: Rig }>>;
  rig: Rig;
  inMeter: Meter;
  outMeter: Meter;
  /** The buffer size asked for with ?buffer=<frames>, or null for the browser's default. */
  requestedBuffer: number | null;
}

/** `?buffer=128` asks the context for a 128-frame callback via latencyHint (seconds = frames / 48000). */
export function requestedBuffer(): number | null {
  const v = new URLSearchParams(location.search).get("buffer");
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function startEngine(ampOptions?: AmpOptions): Promise<LiveEngine> {
  const frames = requestedBuffer();
  const context = new AudioContext(frames ? { latencyHint: frames / 48000 } : { latencyHint: "interactive" });
  await loadRigWorklets(context);
  const app = createEngine(
    (ctx, { defineGraph }) => {
      const rig = buildRig(ctx, { amp: ampOptions });
      wireRig(rig, ctx.destination, defineGraph);
      return { rig };
    },
    { context },
  );
  const rig = app.rig;
  const inMeter = app.core.meter(rig.stage, { rate: 30 });
  const outMeter = app.core.meter(rig.cab, { rate: 30 });
  return { context, app, rig, inMeter, outMeter, requestedBuffer: frames };
}
