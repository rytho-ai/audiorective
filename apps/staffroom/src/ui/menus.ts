/**
 * The toolbar's drop-down menus (dynamics, time signature, key, repeats and jumps), the template menu, and the edits their items make.
 *
 * Reads: the key, marks and repeats cells, the selection.
 */

import { proposals } from "../app/agent-session";
import { $ } from "../app/dom";
import { keyCell, map, marksCell, measures, mine, project, repeatsCell, syncMine, template } from "../app/model";
import { selectedMeasure, selectedNotes } from "../app/selection";
import { endTriplet, state } from "../app/state";
import { setKey, setRepeat, setTimeSignature, trimRepeatMarks } from "@audiorective/daw/score";
import { YOU } from "../authors";
import { t, type MsgId } from "../i18n";
import { problemText } from "../repeat-text";
import {
  describeMeter,
  type DrumPiece,
  GM_DRUMS,
  isThroughout,
  type JumpKind,
  jumpText,
  LEVELS,
  MAJOR_KEYS,
  marksAt,
  measureAtBeat,
  type MeasureMarks,
  playbackOrder,
  signatureName,
  signatureText,
  tonicName,
} from "@audiorective/score";
import { TEMPLATES } from "../templates";
import { refreshChat, refreshPanel, scheduleRender } from "./render-loop";
import { toast } from "./toast";
import { drumPieceName, keyLabel } from "../names";

const MODE_IDS = ["default", "velocity", "gain", "both"] as const;

/** The toolbar's drop-down menus: button id, menu id. At most one is open. */
const POPS = [
  ["moreBtn", "moreMenu"],
  ["voiceBtn", "voiceMenu"],
  ["markBtn", "markMenu"],
  ["kitBtn", "kitMenu"],
  ["dynBtn", "dynMenu"],
  ["meterBtn", "meterMenu"],
  ["keyBtn", "keyMenu"],
  ["repBtn", "repMenu"],
] as const;
/**
 * Keep every open drop-down inside the window: no taller than the room below it (it scrolls inside itself when it
 * has more), and moved left when it would pass the right edge.
 */
export function fitMenus() {
  document.querySelectorAll<HTMLElement>(".menu.on").forEach((el) => {
    el.style.maxHeight = "";
    el.style.left = "";
    el.style.top = "";
    // A menu of the tool palette or of the parts strip stands fixed in the window under its button, so a row scrolling sideways never clips it.
    const home = el.closest(".palette, .strip") ? el.parentElement : null;
    const anchor = home?.getBoundingClientRect();
    if (anchor) {
      el.style.top = `${Math.round(anchor.bottom + 6)}px`;
      el.style.left = `${Math.round(anchor.left)}px`;
    }
    let r = el.getBoundingClientRect();
    // A palette menu with too little room under its button opens above it instead.
    const above = !!anchor && innerHeight - r.top < 220 && anchor.top > innerHeight - r.top;
    el.style.maxHeight = `${Math.max(140, Math.floor(above ? anchor.top - 14 : innerHeight - r.top - 12))}px`;
    if (above) {
      r = el.getBoundingClientRect();
      el.style.top = `${Math.max(8, Math.round(anchor.top - 6 - r.height))}px`;
      r = el.getBoundingClientRect();
    }
    const over = r.right - (innerWidth - 8);
    if (over > 0)
      el.style.left = anchor ? `${Math.max(8, Math.round(anchor.left - over))}px` : `${-Math.min(Math.ceil(over), Math.max(0, r.left - 8))}px`;
  });
}

/** The items of an open drop-down that can take the keyboard: its enabled, visible buttons. */
export const menuItems = (menu: Element) => [...menu.querySelectorAll<HTMLButtonElement>("button:not([disabled])")].filter((b) => b.offsetParent);

/**
 * Keyboard use of one open drop-down: Arrow Up/Down, Home and End move between its items, and Escape closes it (`close`) and returns
 * to its button. Returns true when the key was one of these, and was taken.
 */
export function navigateMenu(ev: KeyboardEvent, menu: Element, button: HTMLElement | null | undefined, close: () => void): boolean {
  const list = menuItems(menu);
  const at = list.indexOf(document.activeElement as HTMLButtonElement);
  const go = (i: number) => {
    ev.preventDefault();
    ev.stopPropagation();
    list[(i + list.length) % list.length]?.focus();
    return true;
  };
  if (ev.key === "ArrowDown") return go(at + 1);
  if (ev.key === "ArrowUp") return go(at < 0 ? -1 : at - 1);
  if (ev.key === "Home") return go(0);
  if (ev.key === "End") return go(-1);
  if (ev.key !== "Escape") return false;
  ev.preventDefault();
  ev.stopPropagation();
  close();
  button?.focus();
  return true;
}

/** After a keyboard activation (not a pointer click) of a drop-down's button, put the focus on the first item once the menu has opened. */
export function focusFirstOnKey(ev: MouseEvent, button: HTMLElement | null, menu: () => Element | null | undefined) {
  if (ev.detail !== 0 || !button) return;
  requestAnimationFrame(() => {
    const el = menu();
    if (button.getAttribute("aria-expanded") === "true" && el) menuItems(el)[0]?.focus();
  });
}

/** The places whose drop-downs are the toolbar's own: the tool row, and the Time / Key / More choices of the parts strip (its part chips keep their own, see ui/parts.ts). */
const POP_HOMES = ":is(.palette, .strip)";

/** Open or fold the small panel of the strip's More chip (room, natural vibrato, repeats). */
export function setMoreOpen(open: boolean) {
  const was = $("#moreSettings").classList.contains("on");
  $("#moreSettings").classList.toggle("on", open);
  $("#moreSettingsBtn").setAttribute("aria-expanded", String(open));
  if (was && !open) closePops(); // the repeats menu belongs to the panel; folding it away takes the menu with it
}

/**
 * Keyboard use of the toolbar's drop-downs (see `navigateMenu`); a menu opened from the keyboard puts the focus on its first item.
 */
export function bindPaletteMenus() {
  document.addEventListener(
    "keydown",
    (ev) => {
      const from = ev.target as HTMLElement;
      if (from.closest("#mixer, .volmenu")) return; // the part chips and their volume slider answer the keys themselves
      if (!from.closest(POP_HOMES)) return;
      // The innermost open menu: the one of the drop-down button the keyboard is on or in, else the panel (More) it is in.
      const menu =
        from.closest<HTMLElement>(".pick")?.querySelector<HTMLElement>(":scope > .menu.on") ??
        from.closest<HTMLElement>(".menu.on") ??
        from.closest<HTMLElement>(".morewrap")?.querySelector<HTMLElement>("#moreSettings.on");
      if (menu)
        navigateMenu(ev, menu, menu.parentElement?.querySelector<HTMLElement>(":scope > button"), () => {
          closePops();
          if (menu.id === "moreSettings") setMoreOpen(false);
        });
    },
    true,
  );
  document.addEventListener("click", (ev) => {
    const button = (ev.target as HTMLElement).closest<HTMLElement>(`${POP_HOMES} .pick > button[aria-haspopup], #moreSettingsBtn`);
    // the toolbar's own click handler opens the menu; look once it has
    focusFirstOnKey(ev, button, () => button?.parentElement?.querySelector(".menu"));
  });
  document.querySelectorAll(".palette, .strip").forEach((row) => row.addEventListener("scroll", fitMenus, { passive: true }));
}

export function closePops(except?: string) {
  for (const [button, menu] of POPS) {
    if (button === except) continue;
    $(`#${menu}`).classList.remove("on");
    $(`#${button}`).setAttribute("aria-expanded", "false");
  }
}
export function togglePop(button: string, menu: string) {
  closePops(button);
  const el = $(`#${menu}`);
  el.classList.toggle("on");
  $(`#${button}`).setAttribute("aria-expanded", String(el.classList.contains("on")));
}
export const closeDynMenu = () => closePops();

/** A small drawing of a piece's notehead (and the circle of an open hi-hat), the way the staff shows it. */
function headSvg(piece: DrumPiece): string {
  const head = {
    normal: `<ellipse cx="9" cy="9" rx="4.6" ry="3.3" transform="rotate(-20 9 9)" fill="currentColor"/>`,
    x: `<path d="M5.2 5.2l7.6 7.6M12.8 5.2l-7.6 7.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    diamond: `<path d="M9 4.2l4.6 4.8L9 13.8 4.4 9z" fill="currentColor"/>`,
    triangle: `<path d="M9 4.4l5 8.8H4z" fill="currentColor"/>`,
  }[piece.notehead];
  const open = piece.articulation === "open" ? `<circle cx="9" cy="2.4" r="1.7" fill="none" stroke="currentColor" stroke-width="1.2"/>` : "";
  return `<svg width="22" height="18" viewBox="0 0 18 18" aria-hidden="true">${head}${open}</svg>`;
}

/** The drum-piece menu: every piece of the kit, the highest on the staff first as on the page, with its notehead and its letter. */
export function renderKitMenu() {
  $("#kitMenu").innerHTML =
    `<p class="menuhead"><b>${t("kit.button")}</b><span>${t("kit.head")}</span></p>` +
    [...GM_DRUMS]
      .reverse()
      .map(
        (p) =>
          `<button class="tool row" role="menuitem" data-kit="${p.keys[0]}" title="${t("kit.pieceTip", { name: drumPieceName(p), key: p.shortcut })}">${headSvg(p)}${drumPieceName(p)}<kbd>${p.shortcut}</kbd></button>`,
      )
      .join("");
}
export function renderDynMenu() {
  const current = marksCell.value.settings.dynamicsMode ?? "default";
  const here = (() => {
    const first = selectedNotes()?.notes[0];
    return first ? String(marksCell.value.notes[first.id]?.dynamic?.level ?? "") : "";
  })();
  $("#dynMenu").innerHTML =
    `<p class="menuhead">${t("dyn.head")} <span>${t("dyn.from")}</span></p>` +
    LEVELS.map((l) => `<button role="menuitem" data-dyn="${l}" aria-checked="${l === here}"><i class="dyn">${l}</i></button>`).join("") +
    `<button role="menuitem" data-dyn="">${t("dyn.clear")}</button>` +
    `<p class="menuhead">${t("dyn.sound")} <span>${t("dyn.soundScope")}</span></p>` +
    MODE_IDS.map(
      (id) => `<button role="menuitemradio" data-dynmode="${id}" aria-checked="${id === current}">${t(`dyn.mode.${id}` as MsgId)}</button>`,
    ).join("") +
    `<p class="menunote">${t("dyn.note")}</p>`;
}

// ---------------------------------------------------------------- time signature
const analysisItem = () => `<button class="analysisitem" role="menuitem" data-analysis>${t("analysis.item")}</button>`;
const METERS: readonly [number, number][] = [
  [2, 4],
  [3, 4],
  [4, 4],
  [6, 8],
  [12, 8],
];

/** The piece's meter in words: "4/4" or "4/4, 6/8 from measure 5". */
export function meterWords(): string {
  const { initial, changes } = describeMeter(map());
  return [signatureName(initial[0], initial[1])]
    .concat(
      changes.map((c) =>
        t("meter.from", { measure: (measureAtBeat(map(), c.beat)?.index ?? 0) + 1, signature: signatureName(c.numerator, c.denominator) }),
      ),
    )
    .join(t("meter.sep"));
}

export function renderMeterMenu() {
  const here = selectedMeasure();
  if (here === undefined && state.meterScope === "from") state.meterScope = "all";
  const bar = map().measures[here ?? 0];
  const shown = state.meterScope === "from" && here !== undefined ? bar : map().measures[0];
  $("#meterLabel").textContent = signatureName(shown.numerator, shown.denominator);
  const inForce = (n: number, d: number) =>
    state.meterScope === "from" && here !== undefined ? bar.numerator === n && bar.denominator === d : isThroughout(map(), n, d);
  $("#meterMenu").innerHTML =
    analysisItem() +
    `<p class="menuhead">${t("meter.scope")}</p>` +
    `<button role="menuitemradio" data-meter-scope="all" aria-checked="${state.meterScope === "all"}">${t("meter.scope.all")}</button>` +
    `<button role="menuitemradio" data-meter-scope="from" aria-checked="${state.meterScope === "from"}"${here === undefined ? " disabled" : ""}>${t("meter.scope.from")}<span class="where">${here === undefined ? t("menu.selectMeasure") : t("menu.measure", { n: here + 1 })}</span></button>` +
    `<p class="menuhead">${t("meter.button")} <span>${meterWords()}</span></p>` +
    METERS.map(
      ([n, d]) =>
        `<button class="sigitem" role="menuitemradio" data-meter="${n}/${d}" aria-checked="${inForce(n, d)}"><span class="sig">${n}/${d}</span><em>${d === 8 ? t("meter.beat8") : t("meter.beat4")}</em></button>`,
    ).join("");
}

export function changeMeter(numerator: number, denominator: number) {
  if (proposals.open) return toast(t("meter.blocked"));
  const here = selectedMeasure();
  const fromMeasure = state.meterScope === "from" && here !== undefined ? here + 1 : undefined;
  try {
    project.edit(
      t("meter.edit", { signature: signatureName(numerator, denominator) }),
      () => {
        setTimeSignature(project, { numerator, denominator, ...(fromMeasure ? { fromMeasure } : {}) });
        trimRepeatMarks(project);
      },
      { author: YOU },
    );
  } catch (error) {
    return toast((error as Error).message);
  }
  afterMeterChange();
  toast(
    fromMeasure
      ? t("meter.changedFrom", { measure: fromMeasure, signature: signatureName(numerator, denominator) })
      : t("meter.changedAll", { signature: signatureName(numerator, denominator) }),
  );
}

/** What follows any change of meter: the loop, and the person's selection. */
export function afterMeterChange() {
  state.selection = null;
  state.input = null;
  endTriplet();
  syncMine(null, []);
  mine.point(null);
  refreshChat();
  refreshPanel();
  scheduleRender();
}

// ---------------------------------------------------------------- repeats and jumps
/** The measures the repeats menu acts on: those the selected notes start in, or the one the cursor or selected rest is in. */
function repeatTarget(): { from: number; to: number } | undefined {
  const chosen = selectedNotes();
  if (chosen) {
    const bars = chosen.notes.map((n) => measureAtBeat(map(), n.start)?.index ?? 0);
    return { from: Math.min(...bars), to: Math.max(...bars) };
  }
  const one = selectedMeasure();
  return one === undefined ? undefined : { from: one, to: one };
}

/** How the repeat marks play, and what is wrong with them. */
const repeatPlan = () => playbackOrder(measures(), repeatsCell.value);

const JUMPS: readonly JumpKind[] = ["dc", "dcAlFine", "dcAlCoda", "ds", "dsAlFine", "dsAlCoda"];
const barsText = (r: { from: number; to: number }) =>
  r.from === r.to ? t("menu.measure", { n: r.from + 1 }) : t("menu.measures", { from: r.from + 1, to: r.to + 1 });

export function renderRepeatMenu() {
  const target = repeatTarget();
  const { problems } = repeatPlan();
  const first = target ? marksAt(repeatsCell.value, target.from) : {};
  const last = target ? marksAt(repeatsCell.value, target.to) : {};
  const off = target ? "" : " disabled";
  const item = (action: string, label: string, on: boolean, note = "") =>
    `<button class="repitem" role="menuitemcheckbox" data-rep="${action}" aria-checked="${on}"${off}><span>${label}</span>${note ? `<em>${note}</em>` : ""}</button>`;
  const times = last.endRepeat ? (last.endRepeat.times ?? 2) : 0;
  const endingOf = (n: number) => !!first.volta && first.volta.passes.length === 1 && first.volta.passes[0] === n;
  $("#repMenu").innerHTML =
    `<p class="menuhead">${t("repeat.button")} <span>${target ? barsText(target) : t("menu.selectMeasure")}</span></p>` +
    (problems.length ? `<p class="repwarn">${t("repeat.problems", { n: problems.length })}</p>` : "") +
    item("start", t("repeat.start"), !!first.startRepeat, "|:") +
    [2, 3, 4].map((n) => item(`end:${n}`, t("repeat.end", { n }), times === n, ":|")).join("") +
    `<p class="menuhead">${t("repeat.endings")} <span>${t("repeat.endingsCover")}</span></p>` +
    item("volta:1", t("repeat.ending1"), endingOf(1), "1.") +
    item("volta:2", t("repeat.ending2"), endingOf(2), "2.") +
    item("volta:0", t("repeat.clearEnding"), false) +
    `<p class="menuhead">${t("repeat.marks")}</p>` +
    item("segno", "Segno", !!first.segno, t("repeat.atFirst")) +
    item("coda", "Coda", !!first.coda, t("repeat.atFirst")) +
    item("fine", "Fine", !!last.fine, t("repeat.atLast")) +
    item("toCoda", "To Coda", !!last.toCoda, t("repeat.atLast")) +
    `<p class="menuhead">${t("repeat.jumps")} <span>${t("repeat.jumpsAt")}</span></p>` +
    JUMPS.map((kind) => item(`jump:${kind}`, jumpText(kind), last.jump === kind)).join("") +
    `<p class="menuhead">${t("repeat.clearHead")}</p>` +
    `<button class="repitem" role="menuitem" data-rep="clear"${off}><span>${t("repeat.clear")}</span></button>`;
  const banner = $("#repBanner");
  banner.hidden = !problems.length;
  banner.innerHTML = problems.length ? `<b>${t("repeat.banner")}</b><ul>${problems.map((p) => `<li>${problemText(p)}</li>`).join("")}</ul>` : "";
}

/** One repeats-menu choice, written as one undo step by the person. See the menu for what each action means. */
export function changeRepeat(action: string) {
  const range = repeatTarget();
  if (!range) return toast(t("repeat.needMeasure"));
  const { from, to } = range;
  const marks = repeatsCell.value;
  const next = new Map<number, MeasureMarks>();
  const get = (m: number) => next.get(m) ?? { ...marksAt(marks, m) };
  const put = (m: number, patch: (cur: MeasureMarks) => MeasureMarks) => next.set(m, patch(get(m)));
  const without = <K extends keyof MeasureMarks>(cur: MeasureMarks, key: K): MeasureMarks => {
    const copy = { ...cur };
    delete copy[key];
    return copy;
  };
  const [kind, arg] = action.split(":");
  let label = t("op.repeat");
  const flag = (key: "startRepeat" | "segno" | "coda" | "fine" | "toCoda", at: number, name: string) => {
    const on = !!marksAt(marks, at)[key];
    label = on ? t("edit.remove", { name }) : name;
    put(at, (cur) => (on ? without(cur, key) : { ...cur, [key]: true }));
  };
  if (kind === "start") flag("startRepeat", from, t("repeat.start"));
  else if (kind === "segno") flag("segno", from, "Segno");
  else if (kind === "coda") flag("coda", from, "Coda");
  else if (kind === "fine") flag("fine", to, "Fine");
  else if (kind === "toCoda") flag("toCoda", to, "To Coda");
  else if (kind === "end") {
    const times = Number(arg);
    const same = marksAt(marks, to).endRepeat?.times === times;
    label = same ? t("repeat.removeEnd") : t("repeat.end", { n: times });
    put(to, (cur) => (same ? without(cur, "endRepeat") : { ...cur, endRepeat: { times } }));
  } else if (kind === "volta") {
    // Any ending that touches the chosen measures goes first; then the new one covers exactly them.
    for (let m = 0; m < measures(); m++) {
      const v = marksAt(marks, m).volta;
      if (v && m <= to && m + (v.measures ?? 1) - 1 >= from) put(m, (cur) => without(cur, "volta"));
    }
    const pass = Number(arg);
    const same = pass > 0 && marksAt(marks, from).volta?.passes.length === 1 && marksAt(marks, from).volta?.passes[0] === pass;
    if (pass > 0 && !same) {
      put(from, (cur) => ({ ...cur, volta: { passes: [pass], measures: to - from + 1 } }));
      // A first ending closes with the repeat bar, so give it one unless the last measure already has it.
      if (pass === 1 && !marksAt(marks, to).endRepeat) put(to, (cur) => ({ ...cur, endRepeat: { times: 2 } }));
    }
    label = pass === 0 || same ? t("repeat.clearEnding") : t(pass === 1 ? "repeat.ending1" : "repeat.ending2");
  } else if (kind === "jump") {
    const same = marksAt(marks, to).jump === arg;
    label = same ? t("repeat.removeJump") : jumpText(arg as JumpKind);
    put(to, (cur) => (same ? without(cur, "jump") : { ...cur, jump: arg as JumpKind }));
  } else if (kind === "clear") {
    label = t("repeat.clear");
    for (let m = from; m <= to; m++) next.set(m, {});
  }
  project.edit(
    label,
    () => {
      for (const [m, value] of next) setRepeat(project, { measure: m + 1, marks: value, clear: !Object.keys(value).length });
    },
    { author: YOU },
  );
  scheduleRender();
}

// ---------------------------------------------------------------- key signature
export function renderKeyMenu() {
  const key = keyCell.value;
  $("#keyLabel").textContent = tonicName(key.fifths, key.mode) + (key.mode === "minor" ? "m" : "");
  $("#keyMenu").innerHTML =
    analysisItem() +
    `<p class="menuhead">${t("key.button")} <span>${t("key.head", { key: keyLabel(key) })}</span></p>` +
    MAJOR_KEYS.map(
      (f) =>
        `<button class="sigitem" role="menuitemradio" data-key="${f}" aria-checked="${f === key.fifths && key.mode !== "minor"}"><span class="sig">${tonicName(f)}</span><em>${signatureText(f)}</em></button>`,
    ).join("") +
    `<p class="menunote">${t("key.note")}</p>`;
}

export function changeKey(fifths: number) {
  const key = keyCell.value;
  if (key.fifths === fifths && key.mode !== "minor") return;
  project.edit(t("key.edit", { key: tonicName(fifths) }), () => void setKey(project, { fifths, mode: "major" }), { author: YOU });
  toast(t("key.changed", { key: keyLabel({ fifths, mode: "major" }) }));
  scheduleRender();
}

export function closeTplMenu() {
  $("#tplMenu").classList.remove("on");
  $("#newBtn").setAttribute("aria-expanded", "false");
}

/** Fill the template menu: the templates, then import (the downloads have their own menu in the top bar, ui/download.ts). */
export function renderTemplateMenu() {
  $("#tplMenu").innerHTML =
    TEMPLATES.map(
      (tpl) =>
        `<button role="menuitem" data-tpl="${tpl.id}" aria-checked="${tpl.id === template.id}"><b>${tpl.name}</b><span>${tpl.hint}</span></button>`,
    ).join("") +
    `<p class="menunote">${t("tpl.note")}</p>
  <div class="menusep"></div>
  <button role="menuitem" class="fileitem" data-file="import"><b>${t("file.import")}</b><span>${t("file.import.hint")}</span></button>`;
}

/** Keep open menus inside the window as it resizes or scrolls. */
export function bindMenus() {
  window.addEventListener("resize", fitMenus);
  window.addEventListener("scroll", fitMenus, { passive: true });
}
