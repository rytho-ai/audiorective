/** One popup at a time, in the design's `.pop` style. Closes on a press outside it, on Escape, or when another opens. */
let current: { el: HTMLElement; close: () => void } | null = null;

export function closePop() {
  current?.close();
}
export function popOpen() {
  return current !== null;
}

type Place = { x: number; y: number } | { right: number; top: number };

export function openPop(el: HTMLElement, at: Place, onClose?: () => void): () => void {
  closePop();
  el.classList.add("pop");
  el.style.position = "fixed";
  el.style.zIndex = "30";
  document.body.append(el);
  if ("x" in at) {
    // keep the whole popup inside the window
    const w = el.offsetWidth,
      h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(at.x, innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.y, innerHeight - h - 8))}px`;
  } else {
    el.style.right = `${at.right}px`;
    el.style.top = `${at.top}px`;
  }
  const down = (e: PointerEvent) => {
    if (!el.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  const close = () => {
    if (current?.el !== el) return;
    current = null;
    document.removeEventListener("pointerdown", down, true);
    document.removeEventListener("keydown", key, true);
    el.remove();
    onClose?.();
  };
  // the opening click must not count as "outside"
  setTimeout(() => document.addEventListener("pointerdown", down, true));
  document.addEventListener("keydown", key, true);
  current = { el, close };
  return close;
}
