import { effect } from "@audiorective/core";
import { defineExtension } from "@audiorective/daw";
import type { App } from "../../app";
import { t } from "../../i18n";

export interface LoopRegionData {
  startBeat: number;
  endBeat: number;
}

/**
 * The loop range, saved in the song so it survives save/open and autosave. `Workspace.loop` is playback state only
 * (not saved), so this extension is the source of truth and `mountLoopSync` feeds the workspace loop from it.
 */
export const loopRegionExt = defineExtension({
  id: "studio.loopRegion",
  defaultValue: (): LoopRegionData | null => null,
});

/** Set the saved loop range as one undo step. */
export function setLoopRegion(app: App, region: LoopRegionData | null, label = t("arrange.loop.edit")): void {
  const ext = app.project.extension(loopRegionExt);
  app.project.edit(label, () => ext.set(region), { author: app.author });
}

let loopHeld = 0;
/** Suspend the saved-range -> `ws.loop` sync (the editors' temporary "loop this clip" owns `ws.loop` meanwhile). Returns release. */
export function holdLoopSync(): () => void {
  loopHeld++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    loopHeld--;
  };
}

function applySavedRegion(app: App): void {
  const region = app.project.extension(loopRegionExt).value;
  const now = app.ws.loop.cells.region.value;
  if (loopHeld) return; // read both cells first so the effect keeps its dependencies
  if (region?.startBeat === now?.startBeat && region?.endBeat === now?.endBeat) return;
  try {
    app.ws.loop.setRegion(region ? { startBeat: region.startBeat, endBeat: region.endBeat } : null);
  } catch (err) {
    console.warn("loop region refused", err);
  }
}

/** Re-apply the saved range to `ws.loop` now (after a hold is released). */
export const syncLoopNow = applySavedRegion;

/** Keep `ws.loop` equal to the song's saved range (also after Undo, New and Open). Returns dispose. */
export function mountLoopSync(app: App): () => void {
  return effect(() => applySavedRegion(app));
}
