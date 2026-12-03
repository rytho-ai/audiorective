// shell/shortcuts.ts: the `?` overlay. It lists `app.keyBindings` (filled by the input feature) grouped by command group, with the
// command's translated label, so a rebinding shows here without any change.
import type { App } from "../core/app";
import type { Dispose } from "../core/features";
import { t } from "../core/i18n";
import { Scope } from "../core/scope";
import { h } from "../ui/dom";

const GROUPS = ["A", "mixer", "browser", "B", "ui"];
const KEY_NAMES: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };

export function mountShortcuts(root: HTMLElement, app: App): Dispose {
  const scope = new Scope();
  const panel = h("div", { class: "overlay-panel", role: "dialog", "aria-modal": "true", "aria-label": t("shell.overlay.title") });
  const backdrop = h("div", { class: "overlay", hidden: true }, panel);
  root.append(backdrop);
  const render = () => {
    panel.replaceChildren(h("div", { class: "overlay-title" }, t("shell.overlay.title")));
    const bindings = app.keyBindings.value;
    if (!bindings.length) panel.append(h("p", { class: "set-empty" }, t("shell.overlay.empty")));
    const grid = h("div", { class: "overlay-groups" });
    for (const g of GROUPS) {
      const rows = bindings.filter((b) => app.commands.get(b.command)?.group === g);
      if (!rows.length) continue;
      grid.append(
        h(
          "section",
          { class: "overlay-group", "data-group": g },
          h("h3", {}, t(`cmd.group.${g}`)),
          ...rows.map((b) =>
            h("div", { class: "overlay-row" }, h("kbd", {}, KEY_NAMES[b.key] ?? b.key), h("span", {}, app.commands.label(b.command))),
          ),
        ),
      );
    }
    panel.append(grid, h("p", { class: "overlay-hint" }, t("shell.overlay.hint")));
  };
  scope.sub(app.shortcutsOpen, (open) => {
    backdrop.hidden = !open;
    if (open) render();
  });
  scope.sub(app.keyBindings, () => app.shortcutsOpen.value && render(), false);
  scope.on(backdrop, "click", (e: MouseEvent) => e.target === backdrop && (app.shortcutsOpen.value = false));
  scope.on(window, "keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape" && app.shortcutsOpen.value) app.shortcutsOpen.value = false;
  });
  return () => scope.dispose();
}
