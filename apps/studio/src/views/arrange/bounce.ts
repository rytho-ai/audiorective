import { renderMixRange } from "@audiorective/daw/runtime";
import type { PCMData } from "@audiorective/core";
import { selectionFor } from "@audiorective/daw/selection";
import type { App } from "../../app";
import { h } from "../../dom";
import { setTrackColor, trackColor } from "../../colors";
import { clipSpanBeats } from "../../layout";
import { toast } from "../../io/toast";
import { t } from "../../i18n";
import { orderedLaneTracks } from "./arrange-ctx";
import { trackOrderExt } from "./track-order";
import "./clip-audio.css";

const CHUNK_BEATS = 16;
let busy = false;

/**
 * Bounce a MIDI track to audio in place. Renders ONLY that track (renderMixRange with trackIds), so the PCM is
 * the track as heard through its instrument, inserts, volume, pan, automation and its bus, before the master stage
 * (includeMaster: false), so the bounce plays back at the level of its source. Then, in one Undo step: a new audio track "<name> (音訊)" right after
 * the source with the PCM as a clip at the same seconds position, and the source MIDI track muted (or, for a single clip, only that clip removed).
 * `clipId` limits the range to that clip; otherwise the whole content of the track.
 */
export async function bounceMidiTrack(app: App, trackId: string, clipId?: string): Promise<void> {
  if (busy) {
    toast(t("arrange.bounce.busy"), "warn");
    return;
  }
  const project = app.project;
  const src = project.tracks.find((t) => t.id === trackId);
  if (!src || src.kind !== "midi") {
    toast(t("arrange.bounce.onlyMidi"), "warn");
    return;
  }
  const clips = clipId ? src.clips.filter((c) => c.id === clipId) : src.clips;
  if (!clips.length) {
    toast(t("arrange.bounce.noClips"), "warn");
    return;
  }
  const spans = clips.map((c) => clipSpanBeats(project, c));
  const startBeat = Math.min(...spans.map((s) => s.start));
  const endBeat = Math.max(...spans.map((s) => s.end));

  busy = true;
  const bar = h("i");
  const label = h("span", {}, t("arrange.bounce.progress", { name: src.name, pct: 0 }));
  const panel = h("div", { class: "bounce-progress", "data-role": "bounce-progress", role: "status" }, label, h("div", { class: "progress" }, bar));
  document.body.append(panel);
  try {
    const version = project.cells.version.value;
    const parts: PCMData[] = [];
    let peak = -Infinity;
    let b = startBeat;
    while (b < endBeat - 1e-6) {
      let e = Math.min(b + CHUNK_BEATS, endBeat);
      if (endBeat - e < CHUNK_BEATS / 4) e = endBeat;
      const r = await renderMixRange(app.ws, {
        expectedVersion: version,
        range: { startBeat: b, endBeat: e },
        trackIds: [trackId],
        includeMaster: false,
      });
      if (r.status !== "rendered") {
        toast(t("arrange.bounce.interrupted"), "warn");
        return;
      }
      parts.push(r.audio);
      peak = Math.max(peak, r.peakDbFS ?? -Infinity);
      b = e;
      const pct = Math.round(Math.min(1, (b - startBeat) / (endBeat - startBeat)) * 100);
      label.textContent = t("arrange.bounce.progress", { name: src.name, pct });
      bar.style.width = `${pct}%`;
    }
    if (!Number.isFinite(peak) || peak < -90) {
      toast(t("arrange.bounce.silent", { name: src.name }), "warn");
      return;
    }
    const audio = concat(parts);
    const at = project.tempoMap.beatToSeconds(startBeat);
    const name = t("arrange.bounce.trackName", { name: src.name });
    const editLabel = t("arrange.bounce.edit");
    const color = trackColor(project, trackId);
    let newId = "";
    project.edit(
      editLabel,
      () => {
        const order = orderedLaneTracks(project).map((t) => t.id);
        const t = project.addTrack(name, "audio");
        newId = t.id;
        setTrackColor(project, t.id, color);
        const idx = order.indexOf(trackId);
        order.splice(idx < 0 ? order.length : idx + 1, 0, t.id);
        project.extension(trackOrderExt).update((arr) => void arr.splice(0, arr.length, ...order));
        project.addAudioClip(t.id, audio, at, { name });
        // a clip bounce replaces only that clip; a whole-track bounce mutes the source track
        if (clipId) project.removeClip(clipId);
        else project.setTrackMuted(trackId, true);
      },
      { author: app.author },
    );
    if (app.ws.cells.needsSync.value) await app.ws.sync();
    app.ui.selectedTrackId.value = newId;
    selectionFor(project).selectTrack(newId);
    toast(t(clipId ? "arrange.bounce.doneClip" : "arrange.bounce.doneTrack", { name, peak: peak.toFixed(1) }), "ok");
  } catch (err) {
    console.error("bounce failed", err);
    toast(t("arrange.bounce.failed", { error: err instanceof Error ? err.message : String(err) }), "error");
  } finally {
    panel.remove();
    busy = false;
  }
}

function concat(parts: PCMData[]): PCMData {
  if (parts.length === 1) return parts[0]!;
  const chs = parts[0]!.channels.length;
  const total = parts.reduce((n, p) => n + p.channels[0]!.length, 0);
  const channels = Array.from({ length: chs }, () => new Float32Array(total));
  let off = 0;
  for (const p of parts) {
    for (let c = 0; c < chs; c++) channels[c]!.set(p.channels[Math.min(c, p.channels.length - 1)]!, off);
    off += p.channels[0]!.length;
  }
  return { sampleRate: parts[0]!.sampleRate, channels };
}
