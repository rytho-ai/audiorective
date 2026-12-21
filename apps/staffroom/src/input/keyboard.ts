/**
 * Keyboard shortcuts: which key calls which command.
 *
 * Reads: `state.input`, the layout (tab staves).
 */

import { mine, syncMine, tabOf } from "../app/model";
import { state } from "../app/state";
import {
  changePitch,
  deleteSelected,
  enterDrum,
  enterFret,
  enterLetter,
  insertAt,
  kitPart,
  moveDrum,
  moveString,
  respell,
  setVoiceOfSelection,
} from "../edit/commands";
import { makeTriplet, moveSelection, setDuration, stepDuration, toggleDot, toggleInput } from "../edit/entry";
import { startLyric } from "../edit/lyrics";
import { hairpinName, openChordEditor, toggleNoteMark, toggleRangeMark, toggleTechnique } from "../edit/marks";
import { t } from "../i18n";
import { redoMine, undoMine } from "../ui/history";
import { scheduleRender } from "../ui/render-loop";
import { togglePlay } from "../ui/transport";

/** MuseScore's Shift keys for articulations; the guitar techniques use other Shift letters (see their button titles). */
const SHIFT_KEYS: Record<string, () => void> = {
  S: () => toggleNoteMark("staccato"),
  V: () => toggleNoteMark("accent"),
  N: () => toggleNoteMark("tenuto"),
  B: () => toggleTechnique("bend"),
  H: () => toggleTechnique("legato"),
  P: () => toggleTechnique("pm"),
  L: () => toggleTechnique("slide"),
  W: () => toggleTechnique("vibrato"),
};

/** The page's keyboard shortcuts. */
export function bindKeyboard() {
  document.addEventListener("keydown", (ev) => {
    const target = ev.target as HTMLElement;
    // A text field and a slider (the volume and room sliders) keep their own keys: the arrows set the slider, not the score's selection.
    if (target.closest("input[type=text], input[type=range], textarea")) return;
    const k = ev.key;
    const mod = ev.ctrlKey || ev.metaKey;
    if (k === " ") {
      ev.preventDefault();
      void togglePlay();
      return;
    }
    if (mod && k.toLowerCase() === "z") {
      ev.preventDefault();
      if (ev.shiftKey) redoMine();
      else undoMine();
      return;
    }
    if (mod && k.toLowerCase() === "y") {
      ev.preventDefault();
      redoMine();
      return;
    }
    if (k === "ArrowUp" || k === "ArrowDown") {
      ev.preventDefault();
      const up = k === "ArrowUp";
      // On a drum staff the arrows move the selected hits to the next piece up or down the map (the staff has no pitch to change).
      if (state.selection?.kind === "notes" && kitPart(state.selection.part)) return moveDrum(up ? 1 : -1);
      const tuning = state.input && tabOf(state.input.part, state.input.staff);
      if (state.input && tuning) {
        // On a tab staff the arrows move the input cursor between strings.
        state.input = { ...state.input, string: Math.max(1, Math.min(tuning.length, state.input.string + (up ? -1 : 1))) };
        scheduleRender();
        return;
      }
      if (ev.altKey) return moveString(up ? -1 : 1);
      if (mod) changePitch(up ? 12 : -12, undefined, up ? t("edit.octaveUp") : t("edit.octaveDown"));
      else changePitch(up ? 1 : -1, up ? "sharp" : "flat", up ? t("edit.semitoneUp") : t("edit.semitoneDown"));
      return;
    }
    if (mod && k.toLowerCase() === "k") {
      ev.preventDefault();
      openChordEditor();
      return;
    }
    if (mod && !ev.shiftKey && !ev.altKey && k.toLowerCase() === "l") {
      ev.preventDefault();
      startLyric();
      return;
    }
    // Ctrl 3 as in MuseScore, and Alt 3 for the browsers that keep Ctrl 3 for switching tabs.
    if ((mod && !ev.shiftKey && !ev.altKey && k === "3") || (ev.altKey && !mod && !ev.shiftKey && ev.code === "Digit3")) {
      ev.preventDefault();
      makeTriplet();
      return;
    }
    // Ctrl Alt 1 and 2 write the selected notes in voice 1 (stems up) or voice 2 (stems down), Ctrl Alt 0 goes back to the automatic voice.
    if (mod && ev.altKey && !ev.shiftKey && /^Digit[012]$/.test(ev.code)) {
      ev.preventDefault();
      setVoiceOfSelection(ev.code === "Digit0" ? null : (Number(ev.code.slice(5)) as 1 | 2));
      return;
    }
    if (mod || ev.altKey) return;
    if (ev.shiftKey && SHIFT_KEYS[k.toUpperCase()]) {
      ev.preventDefault();
      SHIFT_KEYS[k.toUpperCase()]();
      return;
    }
    if (k === "<" || k === ">") {
      ev.preventDefault();
      toggleRangeMark("hairpin", { direction: k === "<" ? "crescendo" : "diminuendo" }, hairpinName(k === "<" ? "crescendo" : "diminuendo"));
      return;
    }
    if (k === "s" || k === "S") {
      ev.preventDefault();
      toggleRangeMark("slur");
      return;
    }
    if (k === "ArrowLeft" || k === "ArrowRight") {
      ev.preventDefault();
      moveSelection(k === "ArrowRight" ? 1 : -1);
    } else if (k === "n" || k === "N") toggleInput();
    else if (k === "Escape") {
      if (state.input) state.input = null;
      else {
        state.selection = null;
        syncMine(null, []);
      }
      mine.point(null);
      scheduleRender();
    } else if (state.input && tabOf(state.input.part, state.input.staff) && /^[0-9]$/.test(k)) enterFret(Number(k));
    else if (state.input && tabOf(state.input.part, state.input.staff) && (k === "+" || k === "=" || k === "-")) stepDuration(k === "-" ? 1 : -1);
    else if (/^[a-zA-Z]$/.test(k) && !ev.shiftKey && enterDrum(k)) ev.preventDefault();
    else if (/^[a-gA-G]$/.test(k)) enterLetter(k);
    else if (k === "0" && state.input) insertAt(state.input.part, state.input.staff, state.input.pos, null);
    else if (k >= "1" && k <= "7") setDuration({ "1": "64", "2": "32", "3": "16", "4": "8", "5": "q", "6": "h", "7": "w" }[k]!);
    else if (k === ".") toggleDot();
    else if (k === "j" || k === "J") respell();
    else if (k === "Delete" || k === "Backspace") {
      ev.preventDefault();
      deleteSelected();
    } else return;
  });
}
