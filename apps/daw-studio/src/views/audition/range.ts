// Audition a range (試聽選區): hear the audio and MIDI tracks in the loop range on a shared repeat; the playhead does not move.
// MIDI plays through each track's instrument and mixer strip; audio goes straight to master (the library's auditionRange).
import { t } from "../../i18n";
import { effect } from "@audiorective/core";
import type { App } from "../../app";
import { toast } from "../../io/toast";
import { loopRegionExt } from "../arrange/loop-region";

export function auditionRangeOf(app: App): { start: number; end: number } | null {
  const r = app.project.extension(loopRegionExt).value;
  if (!r || r.endBeat <= r.startBeat) return null;
  const map = app.project.tempoMap;
  return { start: map.beatToSeconds(r.startBeat), end: map.beatToSeconds(r.endBeat) };
}

/** Tracked: true while a range audition is loading or repeating. */
export const isAuditioningRange = (app: App): boolean => app.ws.cells.auditioningRange.value !== null;

export async function toggleRangeAudition(app: App): Promise<void> {
  if (isAuditioningRange(app)) return app.ws.stopRangeAudition();
  const range = auditionRangeOf(app);
  if (!range) return void toast(t("devices.audition.needRange"), "warn");
  if (!app.project.tracks.some((t) => (t.kind === "audio" || t.kind === "midi") && t.clips.length))
    return void toast(t("devices.audition.noClips"), "warn");
  try {
    void app.ctx.resume();
    if (app.ws.player.isPlaying.value) app.ws.pause(); // one thing sounds at a time; the playhead stays where it was
    await app.ws.auditionRange(range);
  } catch (err) {
    toast(t("devices.audition.failed", { error: err instanceof Error ? err.message : String(err) }), "error", 5000);
  }
}

/** Registers the command; starting the arrangement ends a running range audition. */
export function mountRangeAudition(app: App): () => void {
  app.commands.register(
    "transport.auditionRange",
    () => t("devices.audition.command"),
    () => toggleRangeAudition(app),
  );
  return effect(() => {
    if (app.ws.player.isPlaying.value && app.ws.cells.auditioningRange.value !== null) app.ws.stopRangeAudition();
  });
}
