// Console waveforms. Vertical: one centre column holding the two parallel zoom views. Horizontal: two strips stacked above the decks.
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import type { Scope } from "../../core/scope";
import { h } from "../../ui/dom";
import { WaveView } from "../../ui/wave";

export function mountWaves(scope: Scope, app: App, orientation: "vertical" | "horizontal") {
  const views = app.decks.map((c) => new WaveView(scope, orientation, c.id));
  scope.add(
    app.onFrame(() => {
      app.decks.forEach((c, i) => views[i]!.draw(c, app.position(c)));
    }),
  );
  if (orientation === "vertical") {
    return h(
      "section",
      { class: "waves waves-v", "aria-label": t("console.waves") },
      h("div", { class: "wave-half" }, views[0]!.el),
      h("div", { class: "wave-half" }, views[1]!.el),
    );
  }
  return h(
    "section",
    { class: "waves waves-h", "aria-label": t("console.waves") },
    ...app.decks.map((c, i) => h("div", { class: "wave-strip", "data-deck": c.id }, h("span", { class: "badge small" }, c.id), views[i]!.el)),
  );
}
