/**
 * The docked side panel: flush with the window's right edge under the top bar, like daw-studio's. It holds three tabs: Settings (language,
 * theme, the external agent), Agent (only while an agent is allowed to connect) and History. Its width opens from 0 to a fixed value
 * while the content keeps that width and travels with the edge.
 *
 * The score is not pushed while the panel moves: it slides over the score, and once it has finished opening the score area gives way
 * (`dock-on` on <body>, which the score's ResizeObserver then re-lays out for). Closing releases that room at once, so the panel leaves over
 * a score that already fills the width; nothing is left blank behind it.
 *
 * Reads: `state.external` (whether the Agent tab exists).
 */

import { $ } from "../app/dom";
import { state } from "../app/state";

export type DockKind = "settings" | "agent" | "history";
const KINDS: readonly DockKind[] = ["settings", "agent", "history"];

/** Which tab is showing (null: the panel is closed), and what had the keyboard before it opened. */
let kind: DockKind | null = null;
let opener: HTMLElement | null = null;
/** Counts opens and closes, so a transition that ends after the panel was closed again does nothing. */
let moving = 0;

export const dockKind = () => kind;

/** The tabs a person can use now: the Agent tab only while an agent is allowed to connect. */
const available = (): DockKind[] => KINDS.filter((k) => k !== "agent" || state.external.on);

/** The buttons outside the panel that open it, and what each opens. */
const OPENERS: [string, DockKind][] = [
  ["#settingsBtn", "settings"],
  ["#agentChip", "agent"],
  ["#historyBtn", "history"],
];

/** Draw the tabs and panes for `kind`, and tell each opener whether its tab is showing. */
export function syncDock() {
  if (kind === "agent" && !state.external.on) kind = "settings"; // the agent was switched off while its tab was showing
  const tabs = available();
  for (const k of KINDS) {
    const tab = $(`[data-dock="${k}"]`);
    tab.hidden = !tabs.includes(k);
    tab.setAttribute("aria-selected", String(kind === k));
    tab.tabIndex = kind === k ? 0 : -1;
    $(`#pane${k[0].toUpperCase()}${k.slice(1)}`).hidden = kind !== k;
  }
  for (const [selector, k] of OPENERS) $(selector).setAttribute("aria-expanded", String(kind === k));
}

/** The top bar's height under which the panel starts: the bar scrolls away on a narrow window, and the panel then starts at the window's top. */
function placeUnderTopBar() {
  $("#dock").style.top = `${Math.max(0, Math.round($(".top").getBoundingClientRect().bottom))}px`;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Open the panel on `next` (or switch to it when it is already open). */
export function openDock(next: DockKind) {
  if (!available().includes(next)) next = "settings";
  const dock = $("#dock");
  const wasClosed = kind === null;
  kind = next;
  syncDock();
  if (!wasClosed) return;
  opener = document.activeElement instanceof HTMLElement && !dock.contains(document.activeElement) ? document.activeElement : null;
  placeUnderTopBar();
  const mine = ++moving;
  dock.removeAttribute("inert");
  dock.dataset.open = "true";
  // The score keeps its width while the panel moves; it gives way once the panel is all the way out.
  const settle = () => mine === moving && document.body.classList.add("dock-on");
  if (reducedMotion()) settle();
  else {
    const onEnd = (ev: Event) => {
      if (ev.target !== dock) return;
      dock.removeEventListener("transitionend", onEnd);
      settle();
    };
    dock.addEventListener("transitionend", onEnd);
    // transitionend does not fire if the transition is cancelled (a hidden tab, say): the clock settles it a moment after it should have ended
    const wait = (parseFloat(getComputedStyle(dock).transitionDuration) || 0) * 1000 + 160;
    setTimeout(() => {
      dock.removeEventListener("transitionend", onEnd);
      settle();
    }, wait);
  }
  $(`[data-dock="${next}"]`).focus({ preventScroll: true });
}

/** Close the panel; the score takes the room back at once. `restore` puts the keyboard back where it was before the panel opened. */
export function closeDock(restore = true) {
  if (kind === null) return;
  const dock = $("#dock");
  kind = null;
  moving++;
  document.body.classList.remove("dock-on");
  dock.dataset.open = "false";
  dock.setAttribute("inert", "");
  syncDock();
  if (restore && opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}

/** Open `next`, or close the panel when `next` is already showing. */
export function toggleDock(next: DockKind) {
  if (kind === next) closeDock();
  else openDock(next);
}

/** The tabs, the close button, Esc, and keeping the panel under the top bar. Call once at start. */
export function bindDock() {
  const dock = $("#dock");
  syncDock();
  $("#dockClose").addEventListener("click", () => closeDock());
  $("#dockTabs").addEventListener("click", (ev) => {
    const tab = (ev.target as HTMLElement).closest<HTMLElement>("[data-dock]");
    if (tab) openDock(tab.dataset.dock as DockKind);
  });
  // Arrow keys move between the tabs, as a tab list does.
  $("#dockTabs").addEventListener("keydown", (ev) => {
    const step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    if (!step && ev.key !== "Home" && ev.key !== "End") return;
    const tabs = available();
    const at = tabs.indexOf(kind ?? "settings");
    const next = ev.key === "Home" ? tabs[0] : ev.key === "End" ? tabs[tabs.length - 1] : tabs[(at + step + tabs.length) % tabs.length];
    ev.preventDefault();
    openDock(next);
    $(`[data-dock="${next}"]`).focus();
  });
  OPENERS.forEach(([selector, k]) => {
    if (selector !== "#settingsBtn") $(selector).addEventListener("click", () => toggleDock(k)); // the gear is bound with the language switch
  });
  // Esc closes the panel while the keyboard is in it; anywhere else Esc keeps its meaning for the score.
  document.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key !== "Escape" || kind === null || !dock.contains(ev.target as Node) || ev.defaultPrevented) return;
      ev.preventDefault();
      ev.stopPropagation();
      closeDock();
    },
    true,
  );
  window.addEventListener("scroll", () => kind !== null && placeUnderTopBar(), { passive: true });
  window.addEventListener("resize", () => kind !== null && placeUnderTopBar());
}
