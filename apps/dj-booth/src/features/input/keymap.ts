// The key map as data: `app.keyBindings` is the one table (the keyboard dispatcher, the `?` overlay and the Settings editor all read it).
// This file saves it in the browser (only when it differs from the defaults) and holds the rebinding rules, so the Settings page has no logic.
import type { App, KeyBinding } from "../../core/app";
import { defineSetting } from "../../core/settings";
import { defaultBindings } from "./defaults";

const validMap = (v: unknown) =>
  v === null || (Array.isArray(v) && v.every((b) => b && typeof (b as KeyBinding).key === "string" && typeof (b as KeyBinding).command === "string"));

/** the saved key map; null = the built-in defaults */
const savedMap = defineSetting<KeyBinding[] | null>("keys.map", null, validMap);

const ARROWS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
/** how a normalised key name is written on a key cap */
export const keyLabel = (key: string) => ARROWS[key] ?? key;

const same = (a: KeyBinding[], b: KeyBinding[]) => a.length === b.length && a.every((x, i) => x.key === b[i]!.key && x.command === b[i]!.command);

/** Fill `app.keyBindings` from the saved map (commands that no longer exist are dropped) and save every later change. */
export function installKeyMap(app: App): () => void {
  const saved = savedMap.value;
  app.keyBindings.value = saved ? saved.filter((b) => app.commands.has(b.command)) : defaultBindings();
  return app.keyBindings.subscribe(
    (v) => {
      savedMap.value = same(v, defaultBindings()) ? null : v;
    },
    { immediate: false },
  );
}

export type BindResult = { ok: true } | { ok: false; reason: string; params?: Record<string, string> };

/** Give `command` the key `key` (a normalised name from `keyName`). Refuses with a reason key instead of taking a key another command has. */
export function bindKey(app: App, command: string, key: string): BindResult {
  if (key === " " || key === "Space") return { ok: false, reason: "keys.refuse.space" };
  if (key === "Tab") return { ok: false, reason: "keys.refuse.tab" };
  if (key === "Enter") return { ok: false, reason: "keys.refuse.enter" };
  const taken = app.keyBindings.value.find((b) => b.key === key && b.command !== command);
  if (taken) return { ok: false, reason: "keys.refuse.taken", params: { key: keyLabel(key), command: app.commands.label(taken.command) } };
  const list = app.keyBindings.value;
  const at = list.findIndex((b) => b.command === command);
  app.keyBindings.value = at < 0 ? [...list, { key, command }] : list.map((b, i) => (i === at ? { key, command } : b));
  return { ok: true };
}

export function unbindKey(app: App, command: string) {
  app.keyBindings.value = app.keyBindings.value.filter((b) => b.command !== command);
}

export function restoreDefaultKeys(app: App) {
  app.keyBindings.value = defaultBindings();
}

/** the key a command is bound to, or null */
export const keyOf = (app: App, command: string): string | null => app.keyBindings.value.find((b) => b.command === command)?.key ?? null;
