// Mixing coach: a card in the bottom-right corner of Perform (every layout) that names the single next step of a transition from the deck
// on air to the other one, with the key for it as a key cap. It reads the real state (decks, crossfader, the Simple controller's blend and
// bass swap) and the live key map, and calls no command: it only advises. Files: coach.ts (steps and card), coach.css, strings.ts.
import "./coach.css";
import type { Feature } from "../../core/features";
import { t } from "../../core/i18n";
import { Scope } from "../../core/scope";
import { group, toggleRow } from "../../ui/rows";
import { coachEnabled, installCoach } from "./coach";
import { strings } from "@audiorective/i18n/dj-booth/coach";

export const feature: Feature = {
  strings,
  settings: [
    {
      id: "keyboard.coach",
      tab: "keyboard",
      order: 15,
      mount(el, app) {
        const scope = new Scope();
        // turning it on again also brings back a card dismissed for the session (the setting is the way back)
        group(
          el,
          t("settings.coach.title"),
          toggleRow(scope, { id: "coach", label: t("settings.coach.label"), desc: t("settings.coach.desc"), cell: coachEnabled }),
        );
        void app;
        return () => scope.dispose();
      },
    },
  ],
  install: installCoach,
};
