// core/dnd.ts: drag and drop onto a deck, for every layout. A library row (`trackDraggable`) or a file from the computer (`deckDropZone`)
// loads on the deck it is dropped on. A deck that is on air refuses: the zone shows the reason while the drag is over it, and a drop
// leaves a notice with the same text. (A drop target that sets dropEffect "none" never receives `drop`, so the zone always accepts the
// drop and refuses in the handler.)
import { t } from "../i18n";
import type { App } from "./app";
import type { Scope } from "./scope";
import type { DeckCtl } from "../state/deckctl";
import type { TrackEntry } from "../state/tracks";
import { h } from "../ui/dom";

const MIME = "application/x-dj-booth-track";

/** make a row draggable; the drag carries the library id */
export function trackDraggable(scope: Scope, el: HTMLElement, entry: () => TrackEntry) {
  el.draggable = true;
  scope.on(el, "dragstart", (e: DragEvent) => {
    e.dataTransfer?.setData(MIME, entry().id);
    e.dataTransfer?.setData("text/plain", entry().title);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
  });
}

/** make `el` a drop target for deck `ctl`; returns nothing, cleanup goes through `scope` */
export function deckDropZone(scope: Scope, app: App, el: HTMLElement, ctl: DeckCtl) {
  const hint = h("div", { class: "drop-hint", hidden: true, "data-deck": ctl.id });
  el.classList.add("drop-zone");
  el.append(hint);
  let depth = 0;
  const hide = () => {
    depth = 0;
    hint.hidden = true;
  };
  const show = (e: DragEvent) => {
    const files = e.dataTransfer?.types.includes("Files");
    const refusal = app.loadRefusal(ctl);
    hint.dataset.state = refusal ? "refuse" : "ok";
    hint.textContent =
      refusal ??
      (files
        ? t("dnd.dropFile", { deck: ctl.id })
        : ctl.track.value
          ? t("dnd.dropReplace", { deck: ctl.id, title: ctl.track.value.title })
          : t("dnd.drop", { deck: ctl.id }));
    hint.hidden = false;
  };
  scope.on(el, "dragenter", (e: DragEvent) => {
    e.preventDefault();
    depth++;
    show(e);
  });
  scope.on(el, "dragover", (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    show(e);
  });
  scope.on(el, "dragleave", () => {
    if (--depth <= 0) hide();
  });
  scope.on(el, "drop", (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    hide();
    const id = e.dataTransfer?.getData(MIME);
    if (id) {
      const entry = app.library.value.find((x) => x.id === id);
      if (entry) void app.loadInto(ctl, entry);
      return;
    }
    // a file always joins the library; loadInto refuses (with the reason in the notice) when this deck is on air
    const files = Array.from(e.dataTransfer?.files ?? []);
    void app.addFiles(files, ctl);
  });
}
