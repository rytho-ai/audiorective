import type { StepGridLabels } from "@audiorective/widgets";
import { t } from "../../i18n";

/** The step grid's control captions in the UI language (the widget falls back to English for any it is not given). */
export function stepGridLabels(grid: string): StepGridLabels {
  return {
    grid,
    velocity: t("stepgrid.velocity"),
    offset: t("stepgrid.offset"),
    length: t("stepgrid.length"),
    repeat: t("stepgrid.repeat"),
    pitch: t("stepgrid.pitch"),
    chance: t("stepgrid.chance"),
    fold: t("stepgrid.fold"),
    mute: t("stepgrid.mute"),
    solo: t("stepgrid.solo"),
    steps: t("stepgrid.steps"),
    rate: t("stepgrid.rate"),
    direction: t("stepgrid.direction"),
    swing: t("stepgrid.swing"),
    dir: t("stepgrid.dir"),
  };
}
