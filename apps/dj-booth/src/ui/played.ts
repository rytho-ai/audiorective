// ui/played.ts: the played-in-this-set mark both library views put before a title (state/history.ts decides what counts as played).
import { t } from "../core/i18n";
import { h } from "./dom";

/** a small check before a title played in this set, with the time in its tooltip; nothing for the others */
export function playedMark(at: number | undefined): HTMLElement | string {
  if (at === undefined) return "";
  const d = new Date(at);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return h("span", { class: "played-mark", title: t("lib.played", { time }), "aria-label": t("lib.played", { time }) }, "✓");
}
