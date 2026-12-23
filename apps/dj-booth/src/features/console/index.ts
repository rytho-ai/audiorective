// Console: the dense software layout (decks with platter displays, parallel waveforms, mixer row, library pane). Owned by P0.
// A layout is DOM plus subscriptions over the App: nothing here touches the engine except through commands and DeckCtl methods.
import "./console.css";
import type { Feature } from "../../core/features";
import { Scope } from "../../core/scope";
import { h } from "../../ui/dom";
import { mountDeckPanel } from "./deck";
import { mountLibraryPane } from "./library";
import { mountMixerRow } from "./mixer";
import { mountChips } from "./popovers";
import { strings } from "@audiorective/i18n/dj-booth/console";
import { mountWaves } from "./waves";

export const feature: Feature = {
  strings,
  layouts: [
    {
      id: "console",
      label: "layout.console",
      blurb: "layout.console.blurb",
      order: 10,
      mount(root, app) {
        const outer = new Scope();
        let inner = new Scope();
        const build = () => {
          inner.dispose();
          inner = new Scope();
          root.replaceChildren();
          app.headerSlot?.replaceChildren();
          const orientation = app.settings.waveOrientation.value;
          const waves = mountWaves(inner, app, orientation);
          const a = mountDeckPanel(inner, app, app.A);
          const b = mountDeckPanel(inner, app, app.B);
          const top = h("section", { class: "console-top" }, a.el, orientation === "vertical" ? waves : null, b.el);
          root.append(
            h(
              "div",
              { class: "console", "data-orientation": orientation },
              orientation === "horizontal" ? waves : null,
              top,
              mountMixerRow(inner, app),
              mountLibraryPane(inner, app),
            ),
          );
          if (app.headerSlot) mountChips(inner, app, app.headerSlot);
        };
        build();
        outer.sub(app.settings.waveOrientation, build, false);
        return () => {
          inner.dispose();
          outer.dispose();
        };
      },
    },
  ],
};
