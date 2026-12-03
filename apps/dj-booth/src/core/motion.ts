// core/motion.ts: the one place that decides whether the interface moves, and how a view swap is animated.
// Durations and easings live in ui/motion.css as custom properties; this file only reads them. A swap rebuilds DOM, never the engine.
// Direct data (playheads, waveforms, platter, meters, readouts) is never animated: nothing here touches those.
import { settings } from "./settings";

const query = window.matchMedia("(prefers-reduced-motion: reduce)");
const reduced = () => (settings.motion.value === "system" ? query.matches : settings.motion.value === "reduce");

/** keep <html data-motion> in step with the setting and the system preference; call once at start */
export function installMotion() {
  const apply = () => (document.documentElement.dataset.motion = reduced() ? "reduced" : "full");
  apply();
  settings.motion.subscribe(apply, { immediate: false });
  query.addEventListener("change", apply);
}

/** a duration token from motion.css in ms (0 while motion is reduced) */
export function motionMs(name: "--dur-fast" | "--dur-pop" | "--dur-view" | "--dur-text"): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v.endsWith("ms") ? parseFloat(v) : v.endsWith("s") ? parseFloat(v) * 1000 : 0;
}

/** what a swap animates: the view area, the whole page (skin, language), a Settings page or the Library list */
export type SwapKind = "view" | "page" | "tab" | "crate";

type Vt = { finished: Promise<void> };
type DocVt = Document & { startViewTransition?: (cb: () => void) => Vt };

/**
 * Run `change` (a synchronous DOM rebuild) inside a view transition when the browser has them and motion is on; otherwise run it
 * now. Returns true when a transition was started. The caller's fallback (`enter`) covers browsers without the API.
 */
export function swap(kind: SwapKind, change: () => void): boolean {
  const doc = document as DocVt;
  const html = document.documentElement;
  if (reduced()) {
    change();
    return false;
  }
  if (!doc.startViewTransition) {
    // no view transitions: a page-wide change (skin, language) lets colour tokens ease for a moment instead of flashing
    if (kind === "page") {
      html.dataset.skinFade = "";
      window.setTimeout(() => delete html.dataset.skinFade, motionMs("--dur-view") + 60);
    }
    change();
    return false;
  }
  html.dataset.vt = kind;
  const vt = doc.startViewTransition(change);
  const done = () => {
    if (html.dataset.vt === kind) delete html.dataset.vt;
  };
  vt.finished.then(done, done);
  return true;
}

/** CSS fallback for a freshly mounted element when no view transition ran: a short fade and slide in */
export function enter(el: Element | null | undefined) {
  if (!el || reduced()) return;
  el.classList.add("m-enter");
  el.addEventListener("animationend", () => el.classList.remove("m-enter"), { once: true });
}

/** play the leave animation on `el`, then run `then` (at once when motion is reduced) */
export function dismiss(el: HTMLElement, then: () => void) {
  const ms = motionMs("--dur-pop");
  if (!ms) return then();
  el.dataset.leaving = "";
  window.setTimeout(then, ms);
}
