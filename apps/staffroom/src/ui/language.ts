/**
 * The language switch in the top bar, and everything a switch has to redraw.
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
import { renderKitMenu, renderTemplateMenu } from "./menus";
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

/** The switch's button label and menu: the language in use is the name on the button and the checked item. */
function renderSwitch() {
  $("#langName").textContent = LANGUAGES.find((l) => l.id === language())!.name;
  $("#langMenu").innerHTML = LANGUAGES.map(
    (l) => `<button role="menuitemradio" data-lang="${l.id}" lang="${l.id}" aria-checked="${l.id === language()}">${l.name}</button>`,
  ).join("");
}

function closeSwitch() {
  $("#langMenu").classList.remove("on");
  $("#langBtn").setAttribute("aria-expanded", "false");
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
  $("#langBtn").addEventListener("click", () => {
    const menu = $("#langMenu");
    menu.classList.toggle("on");
    $("#langBtn").setAttribute("aria-expanded", String(menu.classList.contains("on")));
  });
  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const pick = target.closest<HTMLElement>("[data-lang]");
    if (pick) setLanguage(pick.dataset.lang as Language);
    if (!target.closest(".langwrap")) closeSwitch();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeSwitch();
  });
}
