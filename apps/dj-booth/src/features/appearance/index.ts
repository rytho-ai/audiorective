// Settings → Appearance (complete in P0): interface language, layout, skin, Console waveform orientation.
// Layout choices come from the registered layouts, so a new layout feature shows up here without an edit.
import type { Feature } from "../../core/features";
import { languageNames, t } from "../../core/i18n";
import { Scope } from "../../core/scope";
import { group, segRow } from "../../ui/rows";
import { strings } from "@audiorective/i18n/dj-booth/appearance";

export const feature: Feature = {
  strings,
  settings: [
    {
      id: "appearance.language",
      tab: "appearance",
      order: 0,
      mount(el, app) {
        const scope = new Scope();
        group(
          el,
          t("settings.appearance.language.title"),
          segRow(scope, {
            id: "lang",
            label: t("settings.appearance.lang.label"),
            desc: t("settings.appearance.lang.desc"),
            isNew: true,
            options: [
              { value: "en", label: languageNames.en },
              { value: "zh-Hant", label: languageNames["zh-Hant"] },
            ],
            cell: app.settings.lang,
          }),
        );
        return () => scope.dispose();
      },
    },
    {
      id: "appearance.look",
      tab: "appearance",
      order: 10,
      mount(el, app) {
        const scope = new Scope();
        group(
          el,
          t("settings.appearance.look.title"),
          segRow(scope, {
            id: "layout",
            label: t("settings.appearance.layout.label"),
            desc: t("settings.appearance.layout.desc"),
            options: [...app.layouts].sort((a, b) => a.order - b.order).map((l) => ({ value: l.id, label: t(l.label) })),
            cell: app.settings.layout,
          }),
          segRow(scope, {
            id: "skin",
            label: t("settings.appearance.skin.label"),
            desc: t("settings.appearance.skin.desc"),
            options: [
              { value: "dark", label: "Dark" },
              { value: "paper", label: "Paper" },
            ],
            cell: app.settings.skin,
          }),
          segRow(scope, {
            id: "waveOrientation",
            label: t("settings.appearance.wave.label"),
            desc: t("settings.appearance.wave.desc"),
            options: [
              { value: "vertical", label: t("settings.appearance.wave.vertical") },
              { value: "horizontal", label: t("settings.appearance.wave.horizontal") },
            ],
            cell: app.settings.waveOrientation,
          }),
          segRow(scope, {
            id: "waveColour",
            label: t("settings.appearance.colour.label"),
            desc: t("settings.appearance.colour.desc"),
            isNew: true,
            options: [
              { value: "bands", label: t("settings.appearance.colour.bands") },
              { value: "deck", label: t("settings.appearance.colour.deck") },
            ],
            cell: app.settings.waveColour,
          }),
          segRow(scope, {
            id: "motion",
            label: t("settings.appearance.motion.label"),
            desc: t("settings.appearance.motion.desc"),
            isNew: true,
            options: [
              { value: "system", label: t("settings.appearance.motion.system") },
              { value: "reduce", label: t("settings.appearance.motion.reduce") },
              { value: "full", label: t("settings.appearance.motion.full") },
            ],
            cell: app.settings.motion,
          }),
        );
        return () => scope.dispose();
      },
    },
  ],
};
