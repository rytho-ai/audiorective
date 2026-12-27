import "./instrument-controls.js";
import "./play-guide.css";

/** First use starts a real performance. Later help visits leave playback alone. */
export function installGuide(app: string, target: string, action: string) {
  const panel = document.querySelector<HTMLDialogElement>("#instructions")!;
  const help = document.querySelector<HTMLButtonElement>("#how")!;
  const form = panel.querySelector("form")!;
  const close = form.querySelector("button")!;
  const key = "audiorective." + app + ".guide";
  const useH = !["glass-piano", "guitar-studio", "glass-singer"].includes(app);
  let first = true;
  try {
    first = new URLSearchParams(location.search).has("guide") || !localStorage.getItem(key);
  } catch {
    // The instrument also works without persistent storage.
  }

  close.textContent = "Close guide";
  function show() {
    if (panel.open) return;
    if (first) {
      const start = document.createElement("button");
      start.type = "button";
      start.className = "first-sound";
      close.textContent = "Explore first";
      close.classList.add("quiet");
      form.append(start);
      // Samples and WebGL can initialize after the guide is visible.
      function ready() {
        const control = document.querySelector<HTMLButtonElement>(target);
        if (!control || control.disabled || !control.onclick) {
          start.disabled = true;
          start.textContent = "Preparing…";
          if (panel.open) requestAnimationFrame(ready);
          return;
        }
        start.disabled = false;
        start.textContent = action;
        start.onclick = () => {
          panel.close();
          control.click();
        };
      }
      close.autofocus = false;
      const title = panel.querySelector("h2")!;
      title.tabIndex = -1;
      title.autofocus = true;
      panel.showModal();
      ready();
    } else panel.showModal();
  }
  help.onclick = show;
  panel.addEventListener("close", () => {
    first = false;
    form.querySelector(".first-sound")?.remove();
    close.textContent = "Close guide";
    close.classList.remove("quiet");
    try {
      localStorage.setItem(key, "seen");
    } catch {
      // Keep the in-memory choice for this visit.
    }
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (
        (event.key === "?" || (useH && event.key.toLowerCase() === "h")) &&
        !(event.target instanceof HTMLElement && event.target.matches("input[type=text], textarea, [contenteditable]"))
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) {
          if (panel.open) panel.close();
          else show();
        }
      } else if (panel.open && !(event.target instanceof Element && event.target.closest(".instrument-menu"))) event.stopImmediatePropagation();
    },
    true,
  );
  if (first) show();
}
