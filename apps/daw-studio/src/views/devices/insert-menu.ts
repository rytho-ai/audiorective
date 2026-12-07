// The "add an insert" menu every place that adds one shows: the built-in effects, the Ducker and a rack insert.
import type { App } from "../../app";
import { t } from "../../i18n";
import { EFFECT_TYPES, addDucker, addEffect } from "./effects";
import { addRackInsert } from "./patch-card";

export function insertMenuItems(app: App, trackId: string): Array<{ label: string; hint: string; run: () => void }> {
  return [
    ...EFFECT_TYPES.map((x) => ({ label: x.label, hint: x.en, run: () => void addEffect(app, trackId, x.type) })),
    { label: t("devices.fx.ducker"), hint: t("devices.fx.duckerHint"), run: () => void addDucker(app, trackId) },
    { label: t("devices.fx.rack"), hint: "Rack", run: () => void addRackInsert(app, trackId) },
  ];
}
