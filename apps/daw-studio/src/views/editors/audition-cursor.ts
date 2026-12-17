import { effect } from "@audiorective/core";
import type { AuditionPosition, RangeAuditionState } from "@audiorective/daw/runtime";
import type { AudioClip, MidiClip } from "@audiorective/daw/project";
import type { App } from "../../app";
import { latencyParts } from "../../audible-position";

/**
 * The audition cursor of an editor panel: while `workspace.auditionRange` / `auditionAudioClip` plays, the panel that shows the clip draws its own
 * moving position (the arrangement playhead stays where it is). `watchAudition` runs one requestAnimationFrame loop only while an audition is
 * loading or playing and calls `draw(local)` each frame with the position in the clip's own coordinates, then `draw(null)` once when it ends or
 * leaves the clip. `local` is content beats for a MIDI clip (the editors' beat axis) and seconds into the clip for an audio clip.
 */
export function watchAudition(
  app: App,
  localOf: (pos: AuditionPosition, range: RangeAuditionState | null, clipId: string | null) => number | null,
  draw: (local: number | null) => void,
): () => void {
  const ws = app.ws;
  let raf = 0;
  let shown = false;
  const frame = () => {
    const pos = ws.auditionPosition();
    const local = pos ? localOf(pos, ws.cells.auditioningRange.value, ws.cells.auditioningClip.value) : null;
    if (local !== null || shown) draw(local);
    shown = local !== null;
    raf = requestAnimationFrame(frame);
  };
  const stop = effect(() => {
    const active = ws.cells.auditioningRange.value !== null || ws.cells.auditioningClip.value !== null;
    if (active && !raf) raf = requestAnimationFrame(frame);
    if (!active && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      if (shown) draw(null);
      shown = false;
    }
  });
  return () => {
    stop();
    cancelAnimationFrame(raf);
    raf = 0;
  };
}

/** Project seconds the speakers play now, for a range audition's `seconds`: the output path lags it (the audition has no graph latency compensation of its own). */
function heard(app: App, pos: number, range: RangeAuditionState): number {
  const { base, out } = latencyParts(app);
  const t = pos - base - out;
  return t < range.start ? t + (range.end - range.start) : t;
}

/** Content beat of the audition inside a MIDI clip (the editors' beat axis), or null when it is not on this clip's track or outside the clip. */
export function midiAuditionBeat(app: App, clip: MidiClip, trackId: string) {
  return (pos: AuditionPosition, range: RangeAuditionState | null): number | null => {
    if (pos.kind !== "range" || !range || !range.trackIds.includes(trackId)) return null;
    const beat = app.project.tempoMap.secondsToBeat(heard(app, pos.seconds, range)) - clip.time + clip.sourceOffset;
    return beat >= clip.sourceOffset && beat <= clip.sourceOffset + clip.duration ? beat : null;
  };
}

/** Seconds into an audio clip (the Waveform tab's time axis) for a clip audition of it or a range audition over its track, else null. */
export function audioAuditionSeconds(app: App, clip: AudioClip, trackId: string) {
  return (pos: AuditionPosition, range: RangeAuditionState | null, clipId: string | null): number | null => {
    if (pos.kind === "clip") {
      if (clipId !== clip.id) return null;
      const { base, out } = latencyParts(app);
      return Math.max(0, pos.seconds - base - out);
    }
    if (!range || !range.trackIds.includes(trackId)) return null;
    const local = heard(app, pos.seconds, range) - app.project.clipTimeSeconds(clip, 0);
    return local >= 0 && local <= clip.duration ? local : null;
  };
}
