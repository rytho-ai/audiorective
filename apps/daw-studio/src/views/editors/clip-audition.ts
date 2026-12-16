import { effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";

/**
 * "Audition clip" for the MIDI editors, the counterpart of the Waveform editor's button: the open clip repeats on its own track through
 * `workspace.auditionRange` while the arrangement playhead stays where it is (the transport is not started or moved). Unlike "Loop this clip"
 * (listen.ts), which loops the transport, nothing about playback or the song changes. The library ends the audition when the track's
 * clips or notes are edited, and the editor ends it when it closes or shows another clip.
 */
export function clipAuditionButton(app: App, target: () => { clipId: string; trackId: string } | null): { el: HTMLElement; dispose: () => void } {
  const ws = app.ws;
  /** The range this button started, to know whether the running range audition is ours. */
  let mine: { start: number; end: number; trackId: string } | null = null;
  const ours = () => {
    const running = ws.cells.auditioningRange.value;
    return (
      !!running &&
      !!mine &&
      running.start === mine.start &&
      running.end === mine.end &&
      running.trackIds.length === 1 &&
      running.trackIds[0] === mine.trackId
    );
  };
  const el = h("button", {
    class: "pill sm",
    "data-role": "audition-midi-clip",
    title: t("editors.audition.title"),
    onclick: async () => {
      if (untracked(ours)) return ws.stopRangeAudition();
      const open = target();
      const clip = open && app.project.tracks.find((x) => x.id === open.trackId)?.clips.find((c) => c.id === open.clipId);
      if (!open || !clip) return;
      const range = { start: app.project.clipTimeSeconds(clip, 0), end: app.project.clipTimeSeconds(clip, clip.duration) };
      mine = { ...range, trackId: open.trackId };
      try {
        void app.ctx.resume();
        await ws.auditionRange(range, { trackIds: [open.trackId] });
      } catch (err) {
        mine = null;
        toast(t("editors.audition.failed", { error: err instanceof Error ? err.message : String(err) }), "error", 5000);
      }
    },
  });
  const stop = effect(() => {
    const on = ours();
    el.textContent = on ? t("editors.audition.stop") : t("editors.audition.start");
    el.setAttribute("aria-pressed", String(on));
  });
  return {
    el,
    dispose: () => {
      stop();
      if (untracked(ours)) ws.stopRangeAudition();
      mine = null;
    },
  };
}
