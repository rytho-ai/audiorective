/** Command registry + keyboard shortcut table. Views register commands; the table maps keys to ids. */
export interface CommandInfo {
  id: string;
  label: string;
  shortcut?: string;
}

export interface Commands {
  /** Register (or replace) a command. */
  register(id: string, label: string | (() => string), run: () => void | Promise<void>): void;
  /** Run a command by id. Unknown ids are a no-op and return false. */
  run(id: string): boolean;
  /** Every registered command with its shortcut, if any. */
  list(): CommandInfo[];
  /** Shortcut string ("Space", "Mod+Shift+KeyZ") -> command id. Mutable: bind(shortcut, id). */
  readonly shortcuts: Map<string, string>;
  bind(shortcut: string, id: string): void;
  /** Remove the global keydown listener. */
  dispose(): void;
}

/** Default shortcut table. Ids that nobody registered yet are ignored (the key keeps its normal behaviour). */
const DEFAULT_SHORTCUTS: Array<[string, string]> = [
  ["Space", "transport.toggle"],
  ["KeyL", "transport.loop"],
  ["KeyR", "record.toggle"],
  ["Mod+KeyZ", "edit.undo"],
  ["Mod+Shift+KeyZ", "edit.redo"],
  ["Mod+KeyD", "edit.duplicate"],
  ["Delete", "edit.delete"],
  ["Backspace", "edit.delete"],
  ["KeyS", "edit.split"],
];

function chord(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Mod");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(e.code);
  return parts.join("+");
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.tagName === "INPUT") {
    // Sliders, knobs, checkboxes and buttons keep focus after a drag; they must not swallow Cmd+Z or Space.
    const type = (el as HTMLInputElement).type;
    return !["range", "checkbox", "radio", "button", "color"].includes(type);
  }
  return el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

export function createCommands(): Commands {
  const table = new Map<string, { label: string | (() => string); run: () => void | Promise<void> }>();
  const shortcuts = new Map<string, string>(DEFAULT_SHORTCUTS);

  const commands: Commands = {
    register(id, label, run) {
      table.set(id, { label, run });
    },
    run(id) {
      const c = table.get(id);
      if (!c) return false;
      void Promise.resolve(c.run()).catch((err) => console.error(`command ${id} failed`, err));
      return true;
    },
    list() {
      const byId = new Map<string, string>();
      for (const [s, id] of shortcuts) if (!byId.has(id)) byId.set(id, s);
      return [...table].map(([id, c]) => ({ id, label: typeof c.label === "function" ? c.label() : c.label, shortcut: byId.get(id) }));
    },
    shortcuts,
    bind(shortcut, id) {
      shortcuts.set(shortcut, id);
    },
    dispose() {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onSpace, true);
    },
  };

  // Space is handled in the capture phase and stopped there: a focused editor cell (step cell, pad) must not also
  // "activate" on Space; Space only drives the transport. Every other key runs in the bubble phase after the editors.
  function onSpace(e: KeyboardEvent) {
    if (document.body.dataset.start === "open") return; // the start screen covers the editor: its shortcuts stay off
    if (e.code !== "Space" || e.repeat || isTyping(e.target)) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest?.(".pop, [role=dialog], [role=menu], [role=listbox]")) return;
    const id = shortcuts.get(chord(e));
    if (!id || !table.has(id)) return;
    e.preventDefault();
    e.stopPropagation();
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement) active.blur();
    commands.run(id);
  }
  window.addEventListener("keydown", onSpace, true);

  function onKey(e: KeyboardEvent) {
    if (document.body.dataset.start === "open") return;
    if (e.code === "Space" || e.repeat || isTyping(e.target)) return;
    const id = shortcuts.get(chord(e));
    if (!id || !table.has(id)) return;
    e.preventDefault();
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement) active.blur(); // Space must not also "click" a focused button
    commands.run(id);
  }
  window.addEventListener("keydown", onKey);
  return commands;
}
