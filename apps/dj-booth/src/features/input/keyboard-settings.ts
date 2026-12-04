// Settings → Keyboard: the hints switch, the defaults button and the key map editor (click a command's key, press the new one).
import type { App } from "../../core/app";
import type { Dispose, SettingsSection } from "../../core/features";
import { t } from "../../core/i18n";
import { Scope } from "../../core/scope";
import { h } from "../../ui/dom";
import { buttonRow, group, toggleRow } from "../../ui/rows";
import { keyName } from "./keyboard";
import { bindKey, keyLabel, keyOf, restoreDefaultKeys, unbindKey } from "./keymap";

const GROUPS = ["A", "B", "mixer", "browser", "ui"];

function mountKeyMap(el: HTMLElement, app: App): Dispose {
  const scope = new Scope();
  el.classList.add("set-group", "keymap");
  const msg = h("span", { class: "keymap-msg", role: "status", "aria-live": "polite" });
  const filter = h("input", { class: "keymap-filter", type: "search", placeholder: t("keys.filter"), "aria-label": t("keys.filter") });
  const body = h("div", { class: "keymap-groups" });
  el.append(h("div", { class: "set-group-title" }, t("settings.keyboard.map.title")), h("div", { class: "keymap-bar" }, filter, msg), body);

  let capturing: string | null = null;
  let stopCapture: (() => void) | null = null;
  const say = (text: string, kind: "info" | "warn" = "info") => {
    msg.textContent = text;
    msg.dataset.kind = kind;
  };
  const end = () => {
    stopCapture?.();
    stopCapture = null;
    capturing = null;
    render();
  };
  /** the next key press (before the key dispatcher sees it) becomes the binding for `command` */
  const capture = (command: string) => {
    stopCapture?.();
    capturing = command;
    say(t("keys.capture.help"));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        end();
        return say("");
      }
      const label = app.commands.label(command);
      if (e.key === "Backspace" || e.key === "Delete") {
        unbindKey(app, command);
        end();
        return say(t("keys.cleared", { command: label }));
      }
      const name = e.key === " " ? " " : keyName(e);
      if (!name) return say(t("keys.refuse.combo"), "warn");
      const res = bindKey(app, command, name);
      if (!res.ok) return say(t(res.reason, res.params), "warn"); // stay in capture: the user can press another key
      end();
      say(t("keys.bound", { command: label, key: keyLabel(name) }));
    };
    window.addEventListener("keydown", onKey, true);
    stopCapture = () => window.removeEventListener("keydown", onKey, true);
    render();
  };

  const render = () => {
    const q = filter.value.trim().toLowerCase();
    body.replaceChildren();
    for (const g of GROUPS) {
      const rows = app.commands
        .list()
        .filter((c) => c.group === g && !c.args)
        .map((c) => ({ id: c.id, label: app.commands.label(c.id), key: keyOf(app, c.id) }))
        .filter((r) => !q || r.label.toLowerCase().includes(q) || (r.key ?? "").toLowerCase() === q || keyLabel(r.key ?? "").toLowerCase() === q);
      if (!rows.length) continue;
      body.append(
        h(
          "section",
          { class: "keymap-group", "data-group": g },
          h("h3", {}, t(`cmd.group.${g}`)),
          ...rows.map((r) => {
            const b = h(
              "button",
              {
                class: "keycap-btn",
                type: "button",
                "data-command": r.id,
                "data-key": r.key ?? "",
                "data-capturing": capturing === r.id ? "true" : undefined,
                "aria-label": `${r.label}: ${r.key ? keyLabel(r.key) : t("keys.unbound")}`,
              },
              capturing === r.id ? t("keys.capture") : r.key ? keyLabel(r.key) : t("keys.unbound"),
            );
            b.addEventListener("click", () => (capturing === r.id ? end() : capture(r.id)));
            return h("div", { class: "keymap-row" }, h("span", { class: "keymap-label" }, r.label), b);
          }),
        ),
      );
    }
    if (!body.childElementCount) body.append(h("p", { class: "set-empty" }, t("keys.empty")));
  };
  scope.on(filter, "input", render);
  scope.sub(app.keyBindings, () => !capturing && render(), false);
  render();
  return () => {
    stopCapture?.();
    scope.dispose();
  };
}

export const keyboardSections: SettingsSection[] = [
  {
    id: "keyboard.shortcuts",
    tab: "keyboard",
    order: 10,
    mount(el, app) {
      const scope = new Scope();
      group(
        el,
        t("settings.keyboard.shortcuts.title"),
        toggleRow(scope, {
          id: "shortcutHints",
          label: t("settings.keyboard.hints.label"),
          desc: t("settings.keyboard.hints.desc"),
          cell: app.settings.shortcutHints,
        }),
        buttonRow({
          id: "keyDefaults",
          label: t("settings.keyboard.defaults.label"),
          desc: t("settings.keyboard.defaults.desc"),
          button: t("settings.keyboard.defaults.button"),
          onClick: () => restoreDefaultKeys(app),
        }),
      );
      return () => scope.dispose();
    },
  },
  { id: "keyboard.map", tab: "keyboard", order: 20, mount: mountKeyMap },
];
