// ui/key.ts: how a musical key shows. The KEY cell of both library views (Camelot code, short name, a quiet mark when the track mixes with a
// deck), the key in a deck header ("8A · Am", or "8A → 9A · +1" once the deck is key-shifted), and the harmonic hints Simple's Up next
// also uses. The hints compare against each deck's EFFECTIVE key (analysed key + shift). The rule itself is engine/key.ts `harmony`.
import type { App } from "../core/app";
import { t } from "../core/i18n";
import { camelot, harmony, isUncertain, keyLabel, longName, shiftKey, shiftText, type Harmony, type TrackKey } from "../engine/key";
import type { DeckCtl } from "../state/deckctl";
import { h, setAttr, setText } from "./dom";
import { cmdBtn, lit } from "./widgets";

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

/** the key each loaded deck sounds in (analysed key moved by the shift) */
export function deckKeys(app: App): { deck: "A" | "B"; id: string | null; key: TrackKey }[] {
  return app.decks.flatMap((c) => (c.effectiveKey.value ? [{ deck: c.id, id: c.track.value?.id ?? null, key: c.effectiveKey.value }] : []));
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

/** the key in a deck header: "8A · Am", or "8A → 9A · +1" while shifted; "—" while there is none */
export function setKeyBadge(el: HTMLElement, key: TrackKey | null, shift = 0) {
  if (!key) {
    setText(el, "—");
    setAttr(el, "data-state", "none");
    setAttr(el, "title", "");
    return;
  }
  const to = shiftKey(key, shift);
  setText(el, shift ? `${camelot(key)} \u2192 ${camelot(to)} \u00b7 ${shiftText(shift)}` : keyLabel(key));
  setAttr(el, "data-state", isUncertain(key) ? "uncertain" : "sure");
  setAttr(el, "data-shifted", String(shift !== 0));
  setAttr(
    el,
    "title",
    shift
      ? t("key.shift.tip", { from: longName(key), fromCode: camelot(key), to: longName(to), toCode: camelot(to), shift: shiftText(shift) })
      : keyTip(key),
  );
}

/**
 * The KEY group of a deck: - value + and MATCH, all commands (`deck.X.keyshift.*`). Clicking the value resets. The value lights while the deck is
 * shifted; MATCH is off while either deck has no key. `update()` redraws from the deck (call it from the frame loop).
 */
export function keyShiftControl(app: App, ctl: DeckCtl, cls = ""): { el: HTMLElement; update: () => void } {
  const cmd = (s: string) => `deck.${ctl.id}.keyshift.${s}`;
  const down = cmdBtn(app, cmd("down"), "\u2212", { class: "ks-step", title: t("key.shift.down"), aria: t("key.shift.down") });
  const up = cmdBtn(app, cmd("up"), "+", { class: "ks-step", title: t("key.shift.up"), aria: t("key.shift.up") });
  const value = cmdBtn(app, cmd("reset"), "0", { class: "ks-value" });
  const match = cmdBtn(app, cmd("match"), "MATCH", { class: "ks-match", title: t("key.shift.match"), aria: t("key.shift.match") });
  const el = h(
    "div",
    { class: `key-shift ${cls}`.trim(), role: "group", "aria-label": t("key.shift.label"), title: t("key.shift.keylock") },
    h("span", { class: "ks-label" }, t("key.shift.label")),
    down,
    value,
    up,
    match,
  );
  const update = () => {
    const n = ctl.keyShift.value;
    setText(value, shiftText(n));
    setAttr(value, "title", t("key.shift.value", { shift: shiftText(n) }));
    setAttr(value, "aria-label", t("key.shift.value", { shift: shiftText(n) }));
    lit(value, n !== 0);
    const loaded = !!ctl.track.value;
    (down as HTMLButtonElement).disabled = (up as HTMLButtonElement).disabled = !loaded;
    (value as HTMLButtonElement).disabled = !loaded || n === 0;
    (match as HTMLButtonElement).disabled = !ctl.key.value || !app.other(ctl).effectiveKey.value;
  };
  return { el, update };
}
