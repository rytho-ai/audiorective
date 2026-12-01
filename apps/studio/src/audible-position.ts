import type { App } from "./app";

/**
 * What the speakers play lags `ws.position` (the transport clock): the graph's own latency compensation
 * (`workspace.cells.latency`, samples) plus the context's output path (`baseLatency` + `outputLatency`).
 * Anything drawn against the sound (playhead, counters, step highlight) reads these instead of `ws.position`.
 * Seeking / clicking keep using `ws.position` / `ws.seek`: those are transport time, not audible time.
 */
export function latencyParts(app: App): { base: number; out: number; graph: number; total: number } {
  const { ctx, ws } = app;
  const graph = ws.cells.latency.value / ctx.sampleRate;
  const base = Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;
  const out = Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : 0; // 0 until the context runs; can change (device switch)
  return { base, out, graph, total: graph + base + out };
}

export function audibleLagSeconds(app: App): number {
  return latencyParts(app).total;
}

/** Project seconds currently coming out of the speakers (== ws.position while stopped or paused). Loop-aware, clamped to >= 0. */
export function audiblePosition(app: App): number {
  const { ws } = app;
  const pos = ws.position;
  if (ws.transport.state.value !== "playing") return pos;
  let t = pos - audibleLagSeconds(app);
  const map = app.project.tempoMap;
  const region = ws.loop.cells.region.value;
  if (ws.loop.cells.enabled.value && region && region.endBeat > region.startBeat) {
    const a = map.beatToSeconds(region.startBeat);
    const b = map.beatToSeconds(region.endBeat);
    // just after a wrap the sound is still finishing the end of the previous pass
    if (pos >= a && t < a) t += b - a;
  }
  return Math.max(0, t);
}

/** `audiblePosition` in project beats. */
export function audibleBeat(app: App): number {
  return app.project.tempoMap.secondsToBeat(audiblePosition(app));
}

/** Seconds to beats at the current tempo, for lag expressed against a launcher clip position. */
export function audibleLagBeats(app: App): number {
  const map = app.project.tempoMap;
  const beat = map.secondsToBeat(app.ws.position);
  return (audibleLagSeconds(app) * map.bpmAtBeat(beat)) / 60;
}
