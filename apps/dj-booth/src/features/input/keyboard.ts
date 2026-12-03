// The keyboard dispatcher: a key name from the event -> the bound command id -> `commands.run`. Keys do nothing while a text field has
// focus. Hold-type commands (CUE, nudge) run on key down and release on key up; `repeat` commands run again while the key is held.
import type { App } from "../../core/app";

/** "Q", "Shift+1", "ArrowLeft", "?", ";" ... independent of the layout's shifted symbols; null for keys with no name here (modifiers) */
export function keyName(e: KeyboardEvent): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === "?") return "?";
  let base: string | null = null;
  if (/^Key[A-Z]$/.test(e.code)) base = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) base = e.code.slice(5);
  else if (e.code === "Semicolon") base = ";";
  else if (e.code === "Comma") base = ",";
  else if (e.code === "Period") base = ".";
  else if (e.code === "Slash") base = "/";
  else if (e.key.startsWith("Arrow") || ["Escape", "Tab", "Enter", "Backspace", "Delete"].includes(e.key)) base = e.key;
  else if (e.key.length === 1) base = e.key.toUpperCase();
  if (!base) return null;
  return e.shiftKey && base.length === 1 ? `Shift+${base}` : base;
}

export const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  return el.tagName === "INPUT" && !["range", "checkbox", "radio", "button"].includes((el as HTMLInputElement).type);
};

export function installKeyboard(app: App): () => void {
  const held = new Map<string, string>();
  const down = (e: KeyboardEvent) => {
    // typing, a key already taken (the Settings key capture) and IME composition never reach a command
    if (isTyping(e.target) || e.defaultPrevented || e.isComposing) return;
    if (e.key === " " || e.code === "Space") {
      // Space does nothing: no binding, and it must not "click" a focused button either
      e.preventDefault();
      return;
    }
    const name = keyName(e);
    if (!name) return;
    const binding = app.keyBindings.value.find((b) => b.key === name);
    if (!binding) return;
    const cmd = app.commands.get(binding.command);
    if (!cmd) return;
    e.preventDefault();
    if (e.repeat && !cmd.repeat) return;
    if (!e.repeat) held.set(e.code, binding.command);
    app.commands.run(binding.command, "down");
  };
  const up = (e: KeyboardEvent) => {
    if ((e.key === " " || e.code === "Space") && !isTyping(e.target)) e.preventDefault(); // Space must not "click" a focused button on release either
    const id = held.get(e.code);
    if (!id) return;
    held.delete(e.code);
    app.commands.run(id, "up");
  };
  const blur = () => {
    for (const id of held.values()) app.commands.run(id, "up");
    held.clear();
  };
  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  return () => {
    window.removeEventListener("keydown", down);
    window.removeEventListener("keyup", up);
    window.removeEventListener("blur", blur);
  };
}
