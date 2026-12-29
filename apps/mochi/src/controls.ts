import { menusSupported, toggleMenu } from "../../instrument-menu";
import { showDownloads } from "./download";
import { downloadCopy } from "./i18n/download";

// Only web instruments offer installers. Older browsers keep direct access to the guide.
export function helpMenu(button: HTMLElement, kind: "synth" | "color" | "play", guide: () => void) {
  if (!menusSupported) {
    button.onclick = guide;
    return;
  }
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  button.onclick = () => {
    const lang = document.documentElement.lang.startsWith("zh") ? downloadCopy.zh : downloadCopy.en;
    toggleMenu(button, button.title, [
      { label: button.title, selected: false, choose: guide },
      {
        label: lang.label,
        selected: false,
        choose: () => {
          button.focus({ preventScroll: true });
          showDownloads("mochi-" + kind, "Mochi " + kind[0]!.toUpperCase() + kind.slice(1));
        },
      },
    ]);
  };
}

// In the browser the three rabbits share one compact source picker and one controls drawer.
export function phoneControls() {
  const root = document.documentElement;
  const snacks = document.getElementById("snacks")!;
  const controls = document.getElementById("knobs")!;
  controls.setAttribute("aria-controls", "grains shape master rec more");
  const source = document.createElement("button");
  source.id = "source";
  source.setAttribute("aria-controls", "snacks");
  source.setAttribute("aria-expanded", "false");
  source.innerHTML =
    '<canvas width="88" height="88"></canvas><span></span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 10 4-4 4 4"/></svg>';
  snacks.before(source);
  const icon = source.querySelector("canvas")!.getContext("2d")!;
  const label = source.querySelector("span")!;
  // Presets, recordings, file loads and language changes can all replace the current sound.
  function reflect() {
    const selected = snacks.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!selected) return;
    icon.clearRect(0, 0, 88, 88);
    icon.drawImage(selected.querySelector("canvas")!, 0, 0, 88, 88);
    label.textContent = selected.textContent;
    source.title = selected.title || selected.textContent || "";
  }
  new MutationObserver(reflect).observe(snacks, { subtree: true, childList: true, characterData: true, attributeFilter: ["aria-pressed", "title"] });
  reflect();
  const expanded = () => source.getAttribute("aria-expanded") === "true";
  const show = (open: boolean) => source.setAttribute("aria-expanded", String(open));
  source.onclick = () => show(!expanded());
  snacks.addEventListener("click", (event) => {
    if (expanded() && (event.target as Element).closest("button")) {
      show(false);
      source.focus({ preventScroll: true });
    }
  });
  function dismiss(event: Event) {
    if (expanded() && !(event.target as Element).closest("#snacks, #source")) show(false);
  }
  document.addEventListener("pointerdown", dismiss);
  document.addEventListener("focusin", dismiss);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !expanded()) return;
    event.stopPropagation();
    show(false);
    source.focus();
  });
  controls.onclick = () => {
    show(false);
    controls.setAttribute("aria-expanded", String(root.classList.toggle("out")));
  };
  return () => show(false);
}

// Keep the app callbacks, including the instrument's guided first play.
export function utilityBar() {
  const host = document.getElementById("more")!;
  const strip = document.createElement("div");
  strip.id = "utilities";
  strip.append(...host.children);
  host.append(strip);
  function glyph(selector: string, path: string) {
    const button = strip.querySelector(selector);
    if (button) button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
  }
  glyph("#help,.fp-open", "M7.3 8a4.65 4.65 0 0 1 9.3 0c0 3.8-4.6 3.6-4.6 7m0 4.5v.1");
  glyph("#bypass", "M12 3v9M6.3 6.4a8.5 8.5 0 1 0 11.4 0");
}
