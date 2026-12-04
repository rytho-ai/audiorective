// ui/chord.ts: the chord a deck shows under the playhead and the next one, next to the key ("Am7 → F"). Hidden until the track's chords are known
// (analysis running, chord analysis off, or the chord model could not run): nothing is drawn that is not read from the audio. Updated from the frame
// loop, so it follows the playhead, seeks and jumps. The labels are `chordLabel` of the stored Harte label, moved by the deck's key shift.
import { t } from "../core/i18n";
import { readChords } from "../engine/chords";
import type { DeckCtl } from "../state/deckctl";
import { h, setAttr, setText } from "./dom";

export interface ChordReadout {
  el: HTMLElement;
  /** `time` is the playhead in source seconds (`app.position(ctl)`) */
  update(ctl: DeckCtl, time: number): void;
}

/** a chord readout whose elements carry `cls` (for the layout's own size and spacing) next to the shared `chord` class */
export function chordReadout(cls: string): ChordReadout {
  const now = h("span", { class: "chord-now", "data-role": "chord-now" });
  const next = h("span", { class: "chord-next", "data-role": "chord-next" });
  const el = h("span", { class: `chord ${cls}`, "data-role": "deck-chord", hidden: true }, now, next);
  return {
    el,
    update(ctl, time) {
      const r = readChords(ctl.chords.value, time, ctl.keyShift.value);
      el.hidden = !r;
      if (!r) return;
      setText(now, r.now);
      setText(next, r.next ? `→ ${r.next}` : "");
      setAttr(
        el,
        "title",
        r.next ? t("chord.tip.next", { now: r.now, harte: r.harte, next: r.next }) : t("chord.tip", { now: r.now, harte: r.harte }),
      );
    },
  };
}
