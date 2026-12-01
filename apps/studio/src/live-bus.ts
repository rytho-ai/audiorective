import { effect } from "@audiorective/core";
import type { App } from "./app";

/**
 * Live notes (piano-roll audition, on-screen keyboard) are page-side Samplers: the Workspace documents no way to feed a
 * track's own channel strip (`trackMixerOutput` / `trackEffectOutput` are outputs only). The nearest documented path is
 * `workspace.output`, the node that receives the master output. These nodes mimic the strip's level (track volume,
 * mute) and the master volume; inserts, pan, sends and buses are NOT applied. See friction row I-6.
 */
const masters = new WeakMap<App, GainNode>();
const tracks = new WeakMap<App, Map<string, GainNode>>();

function masterBus(app: App): GainNode {
  let g = masters.get(app);
  if (!g) {
    g = new GainNode(app.ctx);
    g.connect(app.ws.output);
    const bus = g;
    effect(() => {
      bus.gain.value = app.project.masterVolume; // tracked: follows master volume and a File > Open
    });
    masters.set(app, g);
  }
  return g;
}

/** The node a live voice for `trackId` connects to (volume and mute of the track, then master volume, then the Workspace output). */
export function liveOutput(app: App, trackId?: string | null): GainNode {
  if (!trackId) return masterBus(app);
  let perApp = tracks.get(app);
  if (!perApp) tracks.set(app, (perApp = new Map()));
  let g = perApp.get(trackId);
  if (!g) {
    const node = (g = new GainNode(app.ctx));
    node.connect(masterBus(app));
    effect(() => {
      const t = app.project.tracks.find((x) => x.id === trackId);
      const anySolo = app.project.tracks.some((x) => x.solo);
      const silent = !t || t.muted || (anySolo && !t.solo);
      node.gain.value = silent ? 0 : t.volume;
    });
    perApp.set(trackId, node);
  }
  return g;
}
