import { SPECS, formatValue, type ParamDef } from "../modules/specs";
import { entryText, entryUnit, parseEntry } from "../modules/entry";
import { openPop } from "./menus";
import { esc } from "./html";
import { t } from "../i18n";

/**
 * The knob menu of AppEdit.dc.html: a field to type a value (number, sum, note name), Reset, and the MIDI learn rows
 * (drawn, inert until P4). `set` receives the parsed value in the knob's own unit, already clamped to its range.
 */
export function openKnobMenu(o: {
  at: { x: number; y: number };
  moduleType: keyof typeof SPECS;
  def: ParamDef;
  value: number;
  set: (v: number) => void;
  say: (text: string) => void;
  /** MIDI learn for this knob: `learn` waits for the next controller that moves (null when cancelled); the menu cancels it when it closes */
  midi?: {
    binding: () => { cc: number; channel: number } | null;
    learn: () => Promise<{ cc: number; channel: number } | null>;
    cancel: () => void;
    forget: () => void;
  };
}) {
  const { def } = o;
  const unit = entryUnit(def);
  const menu = document.createElement("div");
  menu.id = "knob-menu";
  menu.style.width = "236px";
  const HINT = t("knob.hint");
  menu.innerHTML = `
    <div style="padding: 6px 6px 8px; display: flex; flex-direction: column; gap: 7px;">
      <span class="cap2">${SPECS[o.moduleType].title} &middot; ${def.label}</span>
      <div class="field focus"><input id="km-in" type="text" autocomplete="off" spellcheck="false" aria-label="${esc(t("knob.value", { label: def.label }))}" style="flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; color: inherit;" />${unit.label ? `<span class="mute">${unit.label}</span>` : ""}</div>
      <span id="km-hint" class="mute" style="font-size: 12px; font-weight: 500; line-height: 1.35;">${HINT}</span>
    </div>
    <div class="rule"></div>
    <div class="mi" data-act="reset" role="menuitem"><span>${esc(t("knob.reset", { value: formatValue(def, def.default) }))}</span><span class="kbd">${esc(t("knob.doubleClick"))}</span></div>
    <div class="mi" id="km-learn" data-act="learn" role="menuitem"><span>${esc(t("knob.learn"))}</span><span class="kbd" id="km-learn-k"></span></div>
    <div class="mi mute" id="km-forget" data-act="forget" role="menuitem"><span>${esc(t("knob.forget"))}</span></div>
    <div class="rule"></div>
    <div class="mi" style="font-weight: 500; cursor: default;"><span class="mute">${esc(t("knob.drag"))}</span><span class="kbd">${esc(t("knob.dragKeys"))}</span></div>`;
  const close = openPop(menu, o.at, () => o.midi?.cancel());
  const learnRow = menu.querySelector<HTMLElement>("#km-learn")!,
    learnKey = menu.querySelector<HTMLElement>("#km-learn-k")!,
    forgetRow = menu.querySelector<HTMLElement>("#km-forget")!;
  const paintMidi = (armed = false) => {
    const b = o.midi?.binding() ?? null;
    learnRow.classList.toggle("on", armed);
    learnRow.classList.toggle("mute", !o.midi);
    learnKey.textContent = armed ? t("knob.moveControl") : b ? `CC ${b.cc} \u00b7 ch ${b.channel + 1}` : "";
    forgetRow.classList.toggle("mute", !b);
    forgetRow.setAttribute("aria-disabled", String(!b));
    forgetRow.style.cursor = b ? "pointer" : "default";
  };
  paintMidi();
  const input = menu.querySelector<HTMLInputElement>("#km-in")!;
  const hint = menu.querySelector<HTMLElement>("#km-hint")!;
  input.value = entryText(def, o.value);
  input.focus();
  input.select();
  input.addEventListener("input", () => {
    hint.textContent = HINT;
    hint.style.color = "";
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation(); // typing must not reach the rack's own keys (Delete, Enter ...)
    if (e.key !== "Enter") return;
    e.preventDefault();
    const r = parseEntry(input.value, def);
    if (!r.ok) {
      hint.textContent = r.why;
      hint.style.color = "var(--ui-acc)";
      return;
    }
    o.set(r.value);
    close();
    o.say(`${def.label}: ${formatValue(def, r.value)}${r.note ? `. ${r.note}` : ""}`);
  });
  menu.addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "reset") {
      o.set(def.default);
      close();
    } else if (act === "learn" && o.midi) {
      paintMidi(true);
      hint.textContent = t("knob.learnHint");
      void o.midi.learn().then((b) => {
        if (!b) return;
        hint.textContent = HINT;
        paintMidi();
        o.say(t("knob.follows", { label: def.label, cc: b.cc, ch: b.channel + 1 }));
      });
    } else if (act === "forget" && o.midi?.binding()) {
      o.midi.forget();
      paintMidi();
      o.say(t("knob.forgotten", { label: def.label }));
    }
  });
}
