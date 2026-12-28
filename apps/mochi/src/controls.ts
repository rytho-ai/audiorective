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
