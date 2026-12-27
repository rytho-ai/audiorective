// Dragging items out of the browser panel onto a track: samples onto audio lanes (at the drop position), effects and plug-ins onto any
// lane, track row or mixer strip (an instrument plug-in onto a MIDI track). The browser sets `dragging` on dragstart; one document-level listener pair does the rest.
import { t } from "../../i18n";
import type { App } from "../../app";
import { toast } from "../../io/toast";
import { addFromCatalogue, adding, placeFor, type CataloguePlugin } from "../devices/catalogue";
import { addEffect, effectLabel, type EffectType } from "../devices/effects";
import { laneBeat, placeSample } from "./library";

export type Dragging =
  | { kind: "sample"; id: string; name: string }
  | { kind: "effect"; type: EffectType }
  | { kind: "plugin"; plugin: CataloguePlugin };
let dragging: Dragging | null = null;
export const setDragging = (d: Dragging | null) => void (dragging = d);

const TARGET = "[data-track-id], [data-track-row]";
const trackIdOf = (el: HTMLElement) => el.dataset.trackId ?? el.dataset.trackRow ?? null;

/** Wire the drop targets; the listeners stay for as long as the panel is mounted. Returns dispose. */
export function installDrop(app: App, onDone: (msg: string, undo: () => void) => void): () => void {
  let hot: HTMLElement | null = null;
  const clear = () => {
    hot?.classList.remove("br-drop-ok", "br-drop-bad");
    hot = null;
  };
  const targetOf = (e: DragEvent): HTMLElement | null => {
    const from = e.target as HTMLElement | null;
    // clips inside a lane carry the track id too: the lane itself is the drop target
    const el = (from?.closest?.(".arr-lane[data-track-id]") ?? from?.closest?.(TARGET)) as HTMLElement | null;
    return el && !el.classList.contains("auto-lane") ? el : null;
  };
  const accepts = (el: HTMLElement): boolean => {
    const t = app.project.tracks.find((x) => x.id === trackIdOf(el));
    if (!t || !dragging) return false;
    if (dragging.kind === "sample") return t.kind === "audio" && el.classList.contains("arr-lane");
    if (dragging.kind === "plugin") return !adding.value && placeFor(app, dragging.plugin, t) === "track";
    return true;
  };
  const over = (e: DragEvent) => {
    if (!dragging) return;
    const el = targetOf(e);
    if (el !== hot) clear();
    if (!el) return;
    hot = el;
    const ok = accepts(el);
    el.classList.toggle("br-drop-ok", ok);
    el.classList.toggle("br-drop-bad", !ok);
    if (ok) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    }
  };
  const drop = (e: DragEvent) => {
    const d = dragging;
    const el = targetOf(e);
    clear();
    if (!d || !el) return;
    const trackId = trackIdOf(el)!;
    const track = app.project.tracks.find((t) => t.id === trackId);
    if (!track) return;
    e.preventDefault();
    if (d.kind === "sample") {
      if (track.kind !== "audio" || !el.classList.contains("arr-lane"))
        return void toast(t("devices.audition.notAudio", { track: track.name }), "warn");
      if (placeSample(app, d.id, trackId, laneBeat(app, el, e.clientX)))
        onDone(t("devices.audition.placedSample", { name: d.name, track: track.name }), () => void app.project.undo());
    } else if (d.kind === "plugin") {
      if (accepts(el)) void addFromCatalogue(app, d.plugin, trackId);
    } else {
      addEffect(app, trackId, d.type);
      onDone(t("devices.audition.addedEffect", { effect: effectLabel(d.type), track: track.name }), () => void app.project.undo());
    }
  };
  const end = () => {
    clear();
    dragging = null;
  };
  document.addEventListener("dragover", over, true);
  document.addEventListener("drop", drop, true);
  document.addEventListener("dragend", end, true);
  return () => {
    document.removeEventListener("dragover", over, true);
    document.removeEventListener("drop", drop, true);
    document.removeEventListener("dragend", end, true);
    clear();
  };
}
