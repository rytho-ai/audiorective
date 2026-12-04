// ui/channel.ts: the mixer channel controls every layout needs (TRIM, HI, MID, LOW, FILTER knobs and the channel fader), written once.
// Each knob maps 0..1 onto a Strip param; EQ is piecewise so the knob centre is 0 dB, the bottom is a kill, the top is +6 dB.
import { t } from "../core/i18n";
import type { Scope } from "../core/scope";
import { BAND_MAX_DB, KILL_DB } from "../engine/strip";
import type { DeckCtl } from "../state/deckctl";
import { svgKnob } from "./widgets";

export type ChannelKnob = "trim" | "high" | "mid" | "low" | "filter";

const eqToN = (db: number) => (db <= 0 ? ((db - KILL_DB) / -KILL_DB) * 0.5 : 0.5 + (db / BAND_MAX_DB) * 0.5);
const nToEq = (n: number) => (n <= 0.5 ? KILL_DB + (n / 0.5) * -KILL_DB : ((n - 0.5) / 0.5) * BAND_MAX_DB);
const fmtDb = (db: number) => (db <= KILL_DB + 0.5 ? t("mixer.kill") : `${db >= 0 ? "+" : ""}${db.toFixed(1)} dB`);

export function channelKnob(scope: Scope, ctl: DeckCtl, which: ChannelKnob) {
  const p = ctl.strip.params;
  const label = { trim: "TRIM", high: "HI", mid: "MID", low: "LOW", filter: "FILTER" }[which];
  const aria = `${t("deck.name", { deck: ctl.id })} ${label}`;
  if (which === "trim") {
    return svgKnob(scope, {
      label,
      aria,
      home: 0.5,
      get: () => (p.trimDb.value + 12) / 24,
      set: (n) => (p.trimDb.value = n * 24 - 12),
      text: (n) => `${(n * 24 - 12).toFixed(1)} dB`,
    });
  }
  if (which === "filter") {
    return svgKnob(scope, {
      label,
      aria,
      home: 0.5,

      get: () => (p.color.value + 1) / 2,
      set: (n) => (p.color.value = Math.abs(n - 0.5) < 0.012 ? 0 : n * 2 - 1),
      text: (n) =>
        Math.abs(n - 0.5) < 0.012
          ? t("mixer.filter.off")
          : n < 0.5
            ? t("mixer.filter.lp", { pct: Math.round((0.5 - n) * 200) })
            : t("mixer.filter.hp", { pct: Math.round((n - 0.5) * 200) }),
    });
  }
  const param = p[which];
  return svgKnob(scope, {
    label,
    aria,
    home: 0.5,
    get: () => eqToN(param.value),
    set: (n) => (param.value = nToEq(n)),
    text: (n) => fmtDb(nToEq(n)),
  });
}
