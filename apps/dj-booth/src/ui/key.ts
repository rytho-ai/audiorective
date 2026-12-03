// ui/key.ts: how a musical key shows. The KEY cell of both library views (Camelot code, short name, a quiet mark when the track mixes with a
// deck), the key in a deck header, and the harmonic hints Simple's Up next also uses. The rule itself is engine/key.ts `harmony`.
import type { App } from "../core/app";
import { t } from "../core/i18n";
import { camelot, harmony, isUncertain, keyLabel, longName, type Harmony, type TrackKey } from "../engine/key";
import { h, setAttr, setText } from "./dom";

/** how a track relates to one deck */
export interface Hint {
  deck: "A" | "B";
  kind: Harmony;
  /** the sentence the tooltip shows: "Same key as A", "One step from B (8A → 9A)", "Relative of A" */
  text: string;
}

/** the percentage S-KEY is sure, for a tooltip */
const sure = (k: TrackKey) => `${Math.round(k.confidence * 100)} %`;
/** "A minor · 8A", or "Uncertain key" in front when S-KEY is not sure */
export function keyTip(k: TrackKey): string {
  const base = t("key.tip", { name: longName(k), code: camelot(k), sure: sure(k) });
  return isUncertain(k) ? `${t("key.uncertain")} · ${base}` : base;
}

/** the key of the track on each deck that has been analysed */
export function deckKeys(app: App): { deck: "A" | "B"; id: string | null; key: TrackKey }[] {
  return app.decks.flatMap((c) => (c.key.value ? [{ deck: c.id, id: c.track.value?.id ?? null, key: c.key.value }] : []));
}

/** how `key` (of library track `id`) mixes with the loaded decks; a deck that holds the track itself is not a hint */
export function hintsFor(app: App, id: string, key: TrackKey): Hint[] {
  const out: Hint[] = [];
  for (const d of deckKeys(app)) {
    if (d.id === id) continue;
    const kind = harmony(d.key, key);
    if (!kind) continue;
    const text =
      kind === "same"
        ? t("key.hint.same", { deck: d.deck })
        : kind === "step"
          ? t("key.hint.step", { deck: d.deck, from: camelot(d.key), to: camelot(key) })
          : t("key.hint.relative", { deck: d.deck });
    out.push({ deck: d.deck, kind, text });
  }
  return out;
}

/** the content of a KEY cell: "8A · Am" (muted when uncertain, "—" before analysis) and the compatibility mark */
export function keyCell(app: App, id: string, key: TrackKey | null): Node[] {
  if (!key) return [h("span", { class: "key-text", "data-state": "none" }, "—")];
  const label = h("span", { class: "key-text", "data-state": isUncertain(key) ? "uncertain" : "sure", title: keyTip(key) }, keyLabel(key));
  const hints = hintsFor(app, id, key);
  if (!hints.length) return [label];
  const text = hints.map((x) => x.text).join(" · ");
  return [label, h("span", { class: "key-fit", role: "img", title: text, "aria-label": text })];
}

/** the key in a deck header: "8A · Am"; "—" while there is none */
export function setKeyBadge(el: HTMLElement, key: TrackKey | null) {
  setText(el, key ? keyLabel(key) : "—");
  setAttr(el, "data-state", !key ? "none" : isUncertain(key) ? "uncertain" : "sure");
  setAttr(el, "title", key ? keyTip(key) : "");
}
