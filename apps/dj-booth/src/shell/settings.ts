// shell/settings.ts: the Settings route: eight tabs on the left, one page each. Sections come from features (`Feature.settings`),
// grouped by `tab` and sorted by `order`; the shell owns the tab list, the page header and the empty state.
import type { App } from "../core/app";
import { SETTINGS_TABS, type Dispose, type SettingsTabId } from "../core/features";
import { t } from "../i18n";
import { enter, swap } from "../core/motion";
import { settings as stored } from "../core/settings";
import { Scope } from "../core/scope";
import { h } from "../ui/dom";

const ICONS: Record<SettingsTabId, string> = {
  appearance:
    "M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1-.8-1.4-.8-2.4 0-1 .8-1.6 1.8-1.6H17a4 4 0 0 0 4-4c0-4.7-4-8.4-9-8.4zM7.5 11.5h.01M10 7.5h.01M15 7.5h.01",
  decks: "M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  sync: "M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4",
  mixer: "M6 4v16M12 4v16M18 4v16M4 9h4M10 14h4M16 7h4",
  audio: "M4 14v-4h4l5-4v16l-5-4H4zM17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11",
  library: "M4 5h4v14H4zM10 5h4v14h-4zM16 6l3.5-.8 3 13.6-3.5.8z",
  keyboard: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10",
  midi: "M5 4h14v16H5zM9 8v4M12 8v4M15 8v4M8 16h8",
  agent: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
};

export function mountSettings(root: HTMLElement, app: App): Dispose {
  const tabId = (v: unknown): SettingsTabId => ((SETTINGS_TABS as readonly unknown[]).includes(v) ? (v as SettingsTabId) : "appearance");
  let current = app.settingsTab.value ?? tabId(sessionStorage.getItem("dj-booth:settings-tab"));
  const scope = new Scope();
  const disposers: Dispose[] = [];
  const nav = h("nav", { class: "set-nav", "aria-label": t("settings.categories") }, h("span", { class: "set-nav-title" }, t("settings.title")));
  const page = h("div", { class: "set-page" });
  const buttons = new Map<SettingsTabId, HTMLButtonElement>();
  for (const id of SETTINGS_TABS) {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("width", "18");
    icon.setAttribute("height", "18");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "1.8");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", ICONS[id]);
    icon.append(path);
    const b = h(
      "button",
      { class: "set-tab", type: "button", "data-tab": id },
      icon as unknown as Node,
      h(
        "span",
        { class: "set-tab-text" },
        h("span", { class: "set-tab-label" }, t(`settings.tab.${id}.label`)),
        h("span", { class: "set-tab-hint" }, t(`settings.tab.${id}.hint`)),
      ),
    );
    b.addEventListener("click", () => (app.settingsTab.value = id));
    buttons.set(id, b);
    nav.append(b);
  }
  nav.append(h("div", { class: "set-footer" }, t("settings.footer")));

  function render() {
    disposers.splice(0).forEach((d) => d());
    page.replaceChildren();
    buttons.forEach((b, id) => b.setAttribute("aria-current", String(id === current)));
    page.append(
      h(
        "div",
        { class: "set-head" },
        h("span", { class: "set-title" }, t(`settings.tab.${current}.label`)),
        h("span", { class: "set-desc" }, t(`settings.tab.${current}.desc`)),
      ),
    );
    const sections = app.settingsSections.filter((s) => s.tab === current).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    if (!sections.length) page.append(h("p", { class: "set-empty" }, t("settings.empty")));
    for (const s of sections) {
      const el = h("section", { "data-section": s.id });
      page.append(el);
      disposers.push(s.mount(el, app));
    }
  }
  const remember = () => {
    try {
      sessionStorage.setItem("dj-booth:settings-tab", current);
    } catch {
      /* the tab is not remembered */
    }
  };
  render();
  remember();
  // a click on the left, or another part of the app that opens one page
  scope.sub(
    app.settingsTab,
    (id) => {
      if (!id || id === current) return;
      current = id;
      remember();
      if (!swap("tab", render)) enter(page);
    },
    false,
  );
  root.append(h("div", { class: "settings" }, nav, page));
  void stored;
  return () => {
    scope.dispose();
    disposers.splice(0).forEach((d) => d());
  };
}
