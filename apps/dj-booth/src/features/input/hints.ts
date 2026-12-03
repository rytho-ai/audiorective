// Key hints on controls (the "Shortcut hints on controls" setting). Every control that carries `data-cmd="<command id>"` (cmdBtn does)
// gets a small key cap showing the key bound to that command. Layouts need no code: a MutationObserver stamps whatever they mount, and
// the stamp is redone when the key map changes. Off, every cap is removed.
import type { App } from "../../core/app";
import { keyLabel, keyOf } from "./keymap";

export function installHints(app: App): () => void {
  let observer: MutationObserver | null = null;
  let frame = 0;

  const stamp = () => {
    frame = 0;
    document.querySelectorAll<HTMLElement>("[data-cmd]").forEach((el) => {
      const key = keyOf(app, el.dataset.cmd ?? "");
      const cap = el.querySelector<HTMLElement>(":scope > .keycap");
      if (!key) {
        cap?.remove();
        el.removeAttribute("aria-keyshortcuts");
        return;
      }
      const text = keyLabel(key);
      // a control that clips its content (the hot cue pads) would cut a cap that sits on its corner: that cap goes inside instead
      const inset = getComputedStyle(el).overflow !== "visible";
      if (cap) {
        if (cap.textContent !== text) cap.textContent = text;
        cap.classList.toggle("inset", inset);
      } else {
        const k = document.createElement("span");
        k.className = "keycap";
        k.setAttribute("aria-hidden", "true");
        k.textContent = text;
        k.classList.toggle("inset", inset);
        el.append(k);
      }
      el.setAttribute("aria-keyshortcuts", key);
    });
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(stamp);
  };
  const clear = () => {
    document.querySelectorAll(".keycap").forEach((c) => c.remove());
    document.querySelectorAll("[aria-keyshortcuts]").forEach((e) => e.removeAttribute("aria-keyshortcuts"));
  };

  const stopSetting = app.settings.shortcutHints.subscribe(
    (on) => {
      observer?.disconnect();
      observer = null;
      document.body.toggleAttribute("data-hints", on);
      if (!on) return clear();
      stamp();
      observer = new MutationObserver(schedule);
      observer.observe(document.body, { childList: true, subtree: true });
    },
    { immediate: true },
  );
  const stopKeys = app.keyBindings.subscribe(() => app.settings.shortcutHints.value && schedule(), { immediate: false });
  return () => {
    stopSetting();
    stopKeys();
    observer?.disconnect();
    cancelAnimationFrame(frame);
    clear();
  };
}
