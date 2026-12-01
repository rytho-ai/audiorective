import { Sampler } from "@audiorective/core";
import type { App } from "../../app";
import { liveOutput } from "../../live-bus";

/**
 * Note audition for the editors: the Workspace has no documented way to sound a track's saved sampler outside
 * the transport, so this builds one core `Sampler` per saved zone and routes it to the live bus (track volume, master volume, workspace output).
 * Rebuilt when the track's saved sampler object changes (its identity changes with every setTrackSampler / Undo).
 */
interface TrackVoices {
  source: unknown;
  samplers: Sampler[];
}

const cache = new WeakMap<App, Map<string, TrackVoices>>();

function voicesFor(app: App, trackId: string): Sampler[] {
  const track = app.project.tracks.find((t) => t.id === trackId);
  const saved = track?.sampler ?? null;
  let perApp = cache.get(app);
  if (!perApp) cache.set(app, (perApp = new Map()));
  const have = perApp.get(trackId);
  if (have && have.source === saved) return have.samplers;
  have?.samplers.forEach((s) => s.dispose());
  const samplers: Sampler[] = [];
  for (const zone of saved?.zones ?? []) {
    const { channels, sampleRate } = zone.audio;
    const buffer = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate });
    channels.forEach((data, i) => buffer.copyToChannel(data as Float32Array<ArrayBuffer>, i));
    const s = new Sampler(app.ctx, {
      sound: buffer,
      rootNote: zone.rootNote,
      lowNote: zone.lowNote,
      highNote: zone.highNote,
      release: zone.release,
      volume: zone.volume,
    });
    s.output.connect(liveOutput(app, trackId));
    samplers.push(s);
  }
  perApp.set(trackId, { source: saved, samplers });
  return samplers;
}

/** Sound `pitch` through the track's saved sampler for `seconds` (a gate for pitched sounds; drum hits ignore it). */
export function auditionNote(app: App, trackId: string, pitch: number, velocity = 0.8, seconds = 0.35): void {
  if (app.ctx.state !== "running") void app.ctx.resume();
  const when = app.ctx.currentTime;
  for (const s of voicesFor(app, trackId)) {
    s.noteOn(pitch, { velocity, when });
    s.noteOff(pitch, when + seconds);
  }
}

/** Start a held note (key press); returns the release function. */
export function holdNote(app: App, trackId: string, pitch: number, velocity = 0.8): () => void {
  if (app.ctx.state !== "running") void app.ctx.resume();
  const samplers = voicesFor(app, trackId);
  for (const s of samplers) s.noteOn(pitch, { velocity });
  return () => samplers.forEach((s) => s.noteOff(pitch));
}
