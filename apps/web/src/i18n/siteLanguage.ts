export function mountLanguage(control: HTMLElement) {
  const key = "audiorective.site.language";
  function preferred() {
    try {
      const saved = localStorage.getItem(key);
      if (saved === "zh-Hant" || saved === "en") return saved;
    } catch {
      // The switch still works without persistent storage.
    }
    return navigator.language.startsWith("zh") ? "zh-Hant" : "en";
  }

  // Capture the English values once. Only static leaf elements opt in.
  const changes: ((zh: boolean) => void)[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("[data-zh]")) {
    const en = el.textContent;
    changes.push((zh) => {
      el.textContent = zh ? el.dataset.zh! : en;
    });
  }
  for (const [suffix, attribute] of [
    ["label", "aria-label"],
    ["placeholder", "placeholder"],
    ["content", "content"],
  ]) {
    for (const el of document.querySelectorAll(`[data-zh-${suffix}]`)) {
      const en = el.getAttribute(attribute)!;
      const translation = el.getAttribute(`data-zh-${suffix}`)!;
      changes.push((zh) => el.setAttribute(attribute, zh ? translation : en));
    }
  }
  const trigger = control.querySelector<HTMLButtonElement>("[aria-controls]")!;
  const panel = control.querySelector<HTMLElement>("[role=group]")!;
  const choices = Array.from(panel.querySelectorAll("button"));
  function setOpen(open: boolean) {
    panel.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    if (open) choices.find((button) => button.lang === document.documentElement.lang)?.focus();
  }
  trigger.addEventListener("click", () => setOpen(panel.hidden));
  document.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && !control.contains(event.target as Node)) setOpen(false);
  });
  control.addEventListener("focusout", (event) => {
    // Safari does not focus a button that is tapped or clicked, so a tap on a choice arrives here with no next element. Closing then
    // would hide the choice before its click. A press outside is closed by `pointerdown`.
    const next = event.relatedTarget as Node | null;
    if (next && !control.contains(next)) setOpen(false);
  });
  control.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      setOpen(false);
      trigger.focus();
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (panel.hidden) return setOpen(true);
      const index = choices.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      choices[(index + step + choices.length) % choices.length].focus();
    }
  });

  function apply(language: string) {
    document.documentElement.lang = language;
    for (const change of changes) change(language === "zh-Hant");
    for (const button of choices) {
      button.setAttribute("aria-pressed", String(button.lang === language));
    }
    document.dispatchEvent(new Event("site-language"));
  }
  for (const button of choices) {
    button.addEventListener("click", () => {
      apply(button.lang);
      setOpen(false);
      trigger.focus();
      try {
        localStorage.setItem(key, button.lang);
      } catch {
        // Private browsing may disable writes.
      }
    });
  }
  apply(preferred());
  control.hidden = false;
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) apply(preferred());
  });
}
