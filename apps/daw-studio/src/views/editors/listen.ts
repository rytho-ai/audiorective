import { cell, effect, untracked } from "@audiorective/core";
import type { Cell } from "@audiorective/core";
import type { App } from "../../app";
import { h } from "../../dom";
import { t } from "../../i18n";
import { holdLoopSync, syncLoopNow } from "../arrange/loop-region";
import "./editors.css";

/**
 * "Loop this clip": while an editor is open, loop the transport over the open clip and (optionally) solo its track, so edits
 * are heard on the next pass. Everything is temporary and nothing here makes an Undo step:
 *  - the loop goes straight to `ws.loop` (playback state, not saved) while `holdLoopSync` keeps the saved-range sync from
 *    putting the song's own loop back; stopping restores the previous region/enabled state and re-syncs;
 *  - solo uses `project.setTrackSolo` outside `project.edit`, which the library documents as "no Undo step and no new
 *    project.cells.version" (mixer value setters). The previous solo flags of every track are restored exactly.
 */
interface Active {
  clipId: string;
  trackId: string;
  release: () => void;
  stopWatch: () => void;
  prevRegion: { startBeat: number; endBeat: number } | null;
  prevEnabled: boolean;
  prevSolo: Map<string, boolean> | null;
  project: App["project"];
  began: boolean;
}

export interface ClipRange {
  clipId: string;
  trackId: string;
  /** Project beats. */
  startBeat: number;
  endBeat: number;
}

const actives = new WeakMap<App, Active>();
const cells = new WeakMap<App, { clipId: Cell<string | null>; solo: Cell<boolean> }>();

function cellsOf(app: App) {
  let c = cells.get(app);
  if (!c) cells.set(app, (c = { clipId: cell<string | null>(null), solo: cell(false) }));
  return c;
}

/** The clip being listened to, or null (reactive). */
export const listeningClip = (app: App) => cellsOf(app).clipId;
/** The "solo this track" preference (reactive); applied while listening. */
export const soloPreference = (app: App) => cellsOf(app).solo;

function applySolo(a: Active, on: boolean): void {
  const { project } = a;
  if (on && !a.prevSolo) {
    a.prevSolo = new Map(project.tracks.map((x) => [x.id, x.solo]));
    for (const x of project.tracks) project.setTrackSolo(x.id, x.id === a.trackId);
  } else if (!on && a.prevSolo) {
    for (const x of project.tracks) if (a.prevSolo.has(x.id)) project.setTrackSolo(x.id, a.prevSolo.get(x.id)!);
    a.prevSolo = null;
  }
}

/** Set the "solo this track" preference; applies to a running listen at once. */
export function setListenSolo(app: App, on: boolean): void {
  cellsOf(app).solo.value = on;
  const a = actives.get(app);
  if (a) applySolo(a, on);
}

/** End listening: restore solo flags and the loop, then (optionally) pause the transport. A no-op when not listening. */
export function stopListen(app: App, opts: { pause?: boolean } = {}): void {
  const a = actives.get(app);
  if (!a) return;
  actives.delete(app);
  a.stopWatch();
  if (app.project === a.project) applySolo(a, false);
  try {
    app.ws.loop.setRegion(a.prevRegion);
    app.ws.loop.setEnabled(a.prevEnabled);
  } catch (err) {
    console.warn("restore loop refused", err);
  }
  a.release();
  syncLoopNow(app);
  cellsOf(app).clipId.value = null;
  if (opts.pause && app.ws.transport.state.value === "playing") app.ws.pause();
}

/** Stop listening only when it is for this clip (an editor closing or switching clips calls this). */
export function stopListenFor(app: App, clipId: string): void {
  if (actives.get(app)?.clipId === clipId) stopListen(app);
}

export async function startListen(app: App, range: () => ClipRange | null): Promise<void> {
  const first = range();
  if (!first) return;
  stopListen(app);
  const ws = app.ws;
  const project = app.project;
  const a: Active = {
    clipId: first.clipId,
    trackId: first.trackId,
    release: holdLoopSync(),
    stopWatch: () => undefined,
    prevRegion: ws.loop.cells.region.value ? { ...ws.loop.cells.region.value } : null,
    prevEnabled: ws.loop.cells.enabled.value,
    prevSolo: null,
    project,
    began: false,
  };
  actives.set(app, a);
  cellsOf(app).clipId.value = a.clipId;
  try {
    ws.loop.setRegion({ startBeat: first.startBeat, endBeat: first.endBeat });
    ws.loop.setEnabled(true);
  } catch (err) {
    console.warn("loop this clip refused", err);
    stopListen(app);
    return;
  }
  if (cellsOf(app).solo.value) applySolo(a, true);
  a.stopWatch = effect(() => {
    const state = ws.transport.state.value;
    project.cells.revision.value;
    app.project; // tracked: New / Open ends it
    untracked(() => {
      if (actives.get(app) !== a) return;
      if (app.project !== project) return stopListen(app);
      if (a.began && state !== "playing") return stopListen(app); // Space / Stop / the transport pausing ends it
      const r = range();
      if (!r) return stopListen(app, { pause: true }); // the clip was deleted
      const now = ws.loop.cells.region.value;
      if (!now || now.startBeat !== r.startBeat || now.endBeat !== r.endBeat) {
        try {
          ws.loop.setRegion({ startBeat: r.startBeat, endBeat: r.endBeat }); // the clip was moved / resized meanwhile
        } catch {
          /* keep the old region */
        }
      }
    });
  });
  ws.seek(project.tempoMap.beatToSeconds(first.startBeat));
  if (ws.transport.state.value !== "playing") {
    await app.ctx.resume();
    await ws.play();
  }
  if (actives.get(app) === a) a.began = true;
}

/** The header control: a "Loop this clip" pill and a "Solo track" pill. Returns the element; `dispose` ends a running listen for this clip. */
export function listenControls(app: App, range: () => ClipRange | null): { el: HTMLElement; dispose: () => void } {
  const clipId = range()?.clipId ?? "";
  const loopBtn = h("button", { class: "pill sm listen-btn", "data-role": "listen" });
  const soloBtn = h("button", {
    class: "pill sm listen-solo",
    "data-role": "listen-solo",
    text: t("editors.listen.solo"),
    title: t("editors.listen.solo.tip"),
  });
  const el = h("div", { class: "listen" }, loopBtn, soloBtn);
  loopBtn.onclick = () => {
    if (listeningClip(app).value === clipId) stopListen(app, { pause: true });
    else void startListen(app, range);
  };
  soloBtn.onclick = () => setListenSolo(app, !soloPreference(app).value);
  const stop = effect(() => {
    const on = listeningClip(app).value === clipId;
    const solo = soloPreference(app).value;
    loopBtn.textContent = on ? t("editors.listen.stop") : t("editors.listen.start");
    loopBtn.title = t("editors.listen.tip");
    loopBtn.classList.toggle("looping", on);
    loopBtn.setAttribute("aria-pressed", String(on));
    soloBtn.classList.toggle("on", solo);
    soloBtn.setAttribute("aria-pressed", String(solo));
  });
  return {
    el,
    dispose: () => {
      stop();
      stopListenFor(app, clipId);
      el.remove();
    },
  };
}
