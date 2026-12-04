import type { App } from "../app";
import { h } from "../dom";
import { openModal } from "./toast";
import { t } from "../i18n";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const KEY_NAMES: Record<string, string> = { Space: "Space", Delete: "Delete", Backspace: "⌫", Slash: "?", Comma: ",", Escape: "Esc" };

/** "Mod+Shift+KeyZ" -> "⌘⇧Z" / "Ctrl+Shift+Z". */
export function prettyShortcut(s: string): string {
  const parts = s.split("+");
  const key = parts.pop()!;
  const k = KEY_NAMES[key] ?? key.replace(/^Key/, "").replace(/^Digit/, "");
  const mods = parts.map((m) =>
    m === "Mod" ? (isMac ? "⌘" : "Ctrl") : m === "Shift" ? (isMac ? "⇧" : "Shift") : m === "Alt" ? (isMac ? "⌥" : "Alt") : m,
  );
  return isMac ? [...mods, k].join("") : [...mods, k].join("+");
}

const ORDER = ["transport", "record", "edit", "file", "export", "help"];
const group = (id: string) => {
  const i = ORDER.indexOf(id.split(".")[0]!);
  return i < 0 ? ORDER.length : i;
};

export function openHelp(app: App) {
  const byId = new Map<string, string[]>();
  for (const [shortcut, id] of app.commands.shortcuts) byId.set(id, [...(byId.get(id) ?? []), shortcut]);
  const rows = app.commands
    .list()
    .filter((c) => byId.has(c.id))
    .sort((a, b) => group(a.id) - group(b.id));
  const unbound = app.commands.list().filter((c) => !byId.has(c.id));
  const grid = h("div", { class: "help-grid", "data-role": "help-list" });
  for (const c of rows) {
    grid.append(h("span", {}, c.label), h("span", { class: "kbd" }, byId.get(c.id)!.map(prettyShortcut).join(" / ")));
  }
  const body = h("div", {}, grid);
  if (unbound.length) {
    body.append(
      h("p", { style: { marginTop: "12px" } }, t("help.unbound", { n: unbound.length, list: unbound.map((c) => c.label).join(t("help.listSep")) })),
    );
  }
  openModal(t("help.title"), body, { wide: true });
}
