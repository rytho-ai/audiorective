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
  function apply(language: string) {
    document.documentElement.lang = language;
    for (const change of changes) change(language === "zh-Hant");
    for (const button of control.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.lang === language));
    }
    document.dispatchEvent(new Event("site-language"));
  }
  for (const button of control.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      apply(button.lang);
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
