/**
 * The settings menu in the top bar (the language and the theme), and everything a language switch has to redraw.
 *
 * index.html carries its text as `data-i18n` (text), `data-i18n-html` (text with <kbd> or <code>), `data-i18n-title`, `data-i18n-aria` and
 * `data-i18n-placeholder`; `applyStaticText` fills them from the messages. What the other modules draw as they go (menus, panels, history,
 * the score's labels, the status line) is redrawn by `relocalize`. The piece being edited is not touched by a switch, except that a title
 * still carrying the template's own title in the old language follows it.
 *
 * Reads: the language in use, the Project's title.
 */

import { $ } from "../app/dom";
import { project, registerOperations, template } from "../app/model";
import { templateTitle } from "../templates";
import { LANGUAGES, language, onLanguageChange, setLanguage, t, type Language, type MsgId } from "../i18n";
import { renderHistory } from "./history";
import { focusFirstOnKey, navigateMenu, renderKitMenu, renderTemplateMenu } from "./menus";
import { renderMixer, renderSound } from "./parts";
import { refreshChat, refreshPanel, scheduleRender } from "./render-loop";
import { state } from "../app/state";

const msg = (id: string | null) => t(id as MsgId);

/** Fill every `data-i18n*` element of `root` (the whole page by default) from the messages of the language in use. */
export function applyStaticText(root: ParentNode = document) {
  const set = (selector: string, apply: (el: HTMLElement, text: string) => void, attr: string) =>
    root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      if (el.hasAttribute("data-i18n-once") && el.textContent) return;
      apply(el, msg(el.getAttribute(attr)));
    });
  set("[data-i18n]", (el, text) => (el.textContent = text), "data-i18n");
  set("[data-i18n-html]", (el, text) => (el.innerHTML = text), "data-i18n-html");
  set("[data-i18n-title]", (el, text) => el.setAttribute("title", text), "data-i18n-title");
  set("[data-i18n-aria]", (el, text) => el.setAttribute("aria-label", text), "data-i18n-aria");
  set("[data-i18n-placeholder]", (el, text) => el.setAttribute("placeholder", text), "data-i18n-placeholder");
  document.documentElement.lang = language();
}

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
const THEME_KEY = "staffroom.theme";

/** The theme in use: what the person chose, or the system's when they have not. */
export function theme(): Theme {
  const set = document.documentElement.dataset.theme;
  return set === "light" || set === "dark" ? set : "system";
}

/** Light or dark for good, or back to the system's; kept in localStorage (index.html applies it before the first paint). */
export function setTheme(next: Theme) {
  const root = document.documentElement;
  if (next === "system") delete root.dataset.theme;
  else root.dataset.theme = next;
  try {
    if (next === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch {
    /* a private window may refuse storage: the theme still holds for this visit */
  }
  renderSwitch();
  scheduleRender();
}

/** The settings menu: the language in use and the theme in use are the checked items. */
function renderSwitch() {
  $("#langMenu").innerHTML = LANGUAGES.map(
    (l) => `<button role="menuitemradio" data-lang="${l.id}" lang="${l.id}" aria-checked="${l.id === language()}">${l.name}</button>`,
  ).join("");
  $("#themeMenu").innerHTML = THEMES.map(
    (id) => `<button role="menuitemradio" data-theme-choice="${id}" aria-checked="${id === theme()}">${t(`theme.${id}` as const)}</button>`,
  ).join("");
}

function closeSwitch() {
  $("#settingsMenu").classList.remove("on");
  $("#settingsBtn").setAttribute("aria-expanded", "false");
}

let shown: Language = language();
/** Redraw everything that is worded, after the language changed. */
function relocalize() {
  const before = shown;
  shown = language();
  applyStaticText();
  renderSwitch();
  closeSwitch();
  // A piece that still has its template's own title is retitled; one the person named keeps its name.
  if (project.title === templateTitle(template.id, before)) project.setTitle(templateTitle(template.id, shown));
  registerOperations();
  state.external.log.refresh();
  renderTemplateMenu();
  renderKitMenu();
  renderSound();
  renderMixer();
  renderHistory();
  refreshPanel();
  refreshChat();
  scheduleRender();
}

/** Fill the page's text, build the switch and keep both in step with the language. Call once at start. */
export function bindLanguage() {
  applyStaticText();
  renderSwitch();
  onLanguageChange(relocalize);
  const menu = $("#settingsMenu");
  $("#settingsBtn").addEventListener("click", (ev) => {
    menu.classList.toggle("on");
    $("#settingsBtn").setAttribute("aria-expanded", String(menu.classList.contains("on")));
    focusFirstOnKey(ev, $("#settingsBtn"), () => menu);
  });
  $(".settingswrap").addEventListener("keydown", (ev) => {
    if (menu.classList.contains("on")) navigateMenu(ev, menu, $("#settingsBtn"), closeSwitch);
  });
  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const lang = target.closest<HTMLElement>("[data-lang]");
    const choice = target.closest<HTMLElement>("[data-theme-choice]");
    const fromMenu = !!(lang || choice);
    if (choice) setTheme(choice.dataset.themeChoice as Theme);
    if (lang) setLanguage(lang.dataset.lang as Language);
    if (fromMenu || !target.closest(".settingswrap")) closeSwitch();
    if (fromMenu && ev.detail === 0) $("#settingsBtn").focus(); // a keyboard choice returns to the button the menu came from
  });
}
