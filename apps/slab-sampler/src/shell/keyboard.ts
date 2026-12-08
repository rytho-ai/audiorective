import type { ControlId } from "./types";

/**
 * Computer keyboard to control (pads and function controls). The four letter rows mirror the four pad rows as the model is built
 * (the row nearest the display is pads 1-4), so the layout on the keys matches the layout on the device.
 */
export const KEY_MAP: Record<string, ControlId> = {
  Digit1: "pad1",
  Digit2: "pad2",
  Digit3: "pad3",
  Digit4: "pad4",
  KeyQ: "pad5",
  KeyW: "pad6",
  KeyE: "pad7",
  KeyR: "pad8",
  KeyA: "pad9",
  KeyS: "pad10",
  KeyD: "pad11",
  KeyF: "pad12",
  KeyZ: "pad13",
  KeyX: "pad14",
  KeyC: "pad15",
  KeyV: "pad16",
  Space: "patternSelect",
  // function controls (see SHELL.md)
  Digit5: "fx1",
  Digit6: "fx2",
  Digit7: "fx3",
  Digit8: "fx4",
  Digit9: "fx5",
  Digit0: "fx6",
  KeyG: "gate",
  KeyL: "loop",
  KeyB: "reverse",
  KeyH: "latch",
  KeyJ: "startEnd",
  KeyM: "mark",
  KeyK: "keep",
  KeyN: "bpmSync",
  KeyT: "fxbus",
  KeyY: "pitchSpeed",
  KeyU: "subpad",
  KeyI: "input",
  KeyO: "recSetup",
  KeyP: "patternEdit",
  Escape: "exit",
  Backquote: "rec",
  Minus: "resample",
  Equal: "roll",
  Comma: "copy",
};

/** Keys beyond the pad map. `Shift*` is held as `shift`; arrows turn the encoder; the rest press a control. */
export const SPECIAL_KEYS = {
  ShiftLeft: "shift",
  ShiftRight: "shift",
  Enter: "encoder",
  NumpadEnter: "encoder",
  Backspace: "del",
} as const satisfies Record<string, ControlId>;
/** Arrow key to encoder direction (Shift makes the step 10). */
export const ARROW_KEYS: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 };
/** `[` and `]` step through the bank keys. */
export const BANK_KEYS: Record<string, -1 | 1> = { BracketLeft: -1, BracketRight: 1 };

/**
 * The `code` of a key event. Synthetic events (agent-browser, test tools) often carry only `key`, so fall back to it.
 */
export function codeOf(e: { code?: string; key?: string }): string {
  const known = (c: string) => c in KEY_MAP || c in SPECIAL_KEYS || c in ARROW_KEYS || c in BANK_KEYS;
  if (e.code && known(e.code)) return e.code;
  const k = e.key ?? "";
  if (k === "Shift") return "ShiftLeft";
  if (k === " " || k === "Spacebar") return "Space";
  const punct: Record<string, string> = {
    "`": "Backquote",
    "~": "Backquote",
    "-": "Minus",
    _: "Minus",
    "=": "Equal",
    "+": "Equal",
    ",": "Comma",
    "<": "Comma",
  };
  if (punct[k]) return punct[k]!;
  if (k === "[" || k === "{") return "BracketLeft";
  if (k === "]" || k === "}") return "BracketRight";
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  if (known(k)) return k;
  return e.code ?? "";
}
