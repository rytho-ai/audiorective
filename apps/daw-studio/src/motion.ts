/**
 * Motion helpers shared by every view.
 *
 * Rules (Paul's UI notes): motion explains continuity (where it came from / went, same object or not);
 * a user's own discrete action settles in <= 180 ms; external events (agent edit, toast, queued launch) may
 * recruit attention; nothing decorative; playheads, meters and audio-clock readouts are never eased.
 * Everything here is a no-op under `prefers-reduced-motion: reduce`, and CSS durations collapse to 0
 * through the same media query in theme.css.
 */

import { untracked } from "@audiorective/core";
import { settings } from "./settings";

const query = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
/**
 * True when the person asked for no motion: every helper then applies its end state at once.
 * The 設定 > 減少動態 choice wins over the system: 開 forces it, 關 forces motion, 跟隨系統 asks the OS.
 */
export const reduced = (): boolean => {
  const choice = untracked(() => settings.reduceMotion.value);
  return choice === "on" ? true : choice === "off" ? false : !!query?.matches;
};

/** Durations in ms; keep in step with the --dur-* tokens in theme.css. `flight` has no token: it carries clips from one view to another (clip-flight.ts), far enough that 180 ms would read as a jump. */
export const DUR = { pop: 120, spawn: 150, settle: 160, view: 200, flight: 360, glow: 1100 } as const;
export const EASE = "cubic-bezier(0.2, 0.7, 0.2, 1)";

type Keys = Keyframe[] | PropertyIndexedKeyframes;

/** Web Animations wrapper: returns null (and does nothing) under reduced motion or without WAAPI. */
export function animate(el: Element, keyframes: Keys, ms: number, opts: KeyframeAnimationOptions = {}): Animation | null {
  if (reduced() || typeof el.animate !== "function") return null;
  return el.animate(keyframes, { duration: ms, easing: EASE, fill: "backwards", ...opts });
}

/** A newly created object grows out of its own position. */
export function spawn(el: Element, ms: number = DUR.spawn, elapsed = 0): void {
  const a = animate(el, [{ opacity: 0, transform: "scale(0.88)" }, { transform: "scale(1)" }], ms); // the end frame is the element's own opacity
  if (a && elapsed > 0) a.currentTime = elapsed; // resume a grow that an earlier redraw had already started
}

/** A removed object collapses where it was. The element must already sit at its old place; it removes itself. */
export function collapse(el: HTMLElement, ms: number = DUR.spawn): void {
  const a = animate(el, [{ transform: "scale(1)" }, { opacity: 0, transform: "scale(0.88)" }], ms, { fill: "forwards" });
  if (!a) return el.remove();
  a.onfinish = () => el.remove();
  a.oncancel = () => el.remove();
}

/** FLIP: the element is already at its new place; play it from the old offset to rest. */
export function slideFrom(el: Element, dx: number, dy: number, ms: number = DUR.settle): void {
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
  animate(el, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], ms);
}

/** Copies canvas pixels from a live subtree into its clone (cloneNode leaves canvases blank). */
function copyCanvases(from: Element, to: Element): void {
  const a = from.querySelectorAll("canvas");
  const b = to.querySelectorAll("canvas");
  a.forEach((src, i) => {
    const dst = b[i];
    if (!dst) return;
    try {
      dst.getContext("2d")?.drawImage(src, 0, 0);
    } catch {
      /* tainted or zero-sized canvas: the clone just stays blank */
    }
  });
}

/**
 * Swap the content of `root` with a cross-fade and a slight slide in the direction of travel
 * (dir +1: new content comes from the right, -1 from the left, 0: fade only).
 * `mutate` disposes the old content and mounts the new one; the old pixels stay on top as a snapshot meanwhile.
 * `root` must be a positioned box that clips its overflow.
 */
export function crossfade(root: HTMLElement, dir: number, mutate: () => void, ms: number = DUR.view): void {
  if (reduced() || !root.firstElementChild || !root.isConnected) {
    mutate();
    return;
  }
  const out = document.createElement("div");
  out.className = "xf-out";
  out.setAttribute("aria-hidden", "true");
  for (const child of Array.from(root.children)) {
    if (child.classList.contains("xf-out")) continue;
    const copy = child.cloneNode(true) as HTMLElement;
    copyCanvases(child, copy);
    out.append(copy);
  }
  // fixed size so the snapshot does not reflow while the real box animates its own height
  out.style.height = `${root.clientHeight}px`;
  root.querySelectorAll(":scope > .xf-out").forEach((n) => n.remove());
  mutate();
  const fresh = Array.from(root.children).filter((c) => !c.classList.contains("xf-out"));
  root.append(out);
  const shift = 14 * dir;
  for (const el of fresh)
    animate(
      el,
      [
        { opacity: 0, transform: `translateX(${shift}px)` },
        { opacity: 1, transform: "translateX(0)" },
      ],
      ms,
    );
  const a = animate(
    out,
    [
      { opacity: 1, transform: "translateX(0)" },
      { opacity: 0, transform: `translateX(${-shift}px)` },
    ],
    ms,
    {
      fill: "forwards",
    },
  );
  if (a) {
    a.onfinish = () => out.remove();
    a.oncancel = () => out.remove();
  } else out.remove();
}

/**
 * A sliding indicator under a segmented group: the active option is the child with aria-pressed="true".
 * Same object (the highlight) travelling between options, so it slides instead of re-appearing.
 */
export function attachSlider(group: HTMLElement): () => void {
  group.classList.add("slide-seg");
  const ind = document.createElement("span");
  ind.className = "slide-ind";
  ind.setAttribute("aria-hidden", "true");
  group.prepend(ind);
  let placedOnce = false;
  const place = () => {
    const on = group.querySelector<HTMLElement>(':scope > [aria-pressed="true"]');
    if (!on || on.offsetWidth === 0) {
      ind.style.opacity = "0";
      return;
    }
    ind.style.opacity = "1";
    ind.style.width = `${on.offsetWidth}px`;
    ind.style.height = `${on.offsetHeight}px`;
    ind.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
    if (!placedOnce) {
      placedOnce = true;
      // first placement is instant; later ones transition
      requestAnimationFrame(() => requestAnimationFrame(() => group.classList.add("ready")));
    }
  };
  const mo = new MutationObserver(place);
  mo.observe(group, { attributes: true, attributeFilter: ["aria-pressed"], subtree: true, childList: true });
  const ro = new ResizeObserver(place);
  ro.observe(group);
  place();
  void document.fonts?.ready.then(place);
  return () => {
    mo.disconnect();
    ro.disconnect();
    ind.remove();
  };
}

/** Violet pulse on clips an agent just touched (an external event, so it may recruit attention). */
export function glowClips(ids: Iterable<string>): void {
  if (reduced()) return;
  for (const id of ids) {
    document.querySelectorAll<HTMLElement>(`.arr-clip[data-clip-id="${CSS.escape(id)}"]`).forEach((el) => {
      el.classList.remove("agent-glow");
      void el.offsetWidth; // restart the animation
      el.classList.add("agent-glow");
      window.setTimeout(() => el.classList.remove("agent-glow"), DUR.glow + 100);
    });
  }
}

/** Fade an overlay (dialog backdrop) out, then remove it. */
export function leave(el: HTMLElement, ms: number = DUR.pop): void {
  if (reduced()) return el.remove();
  el.classList.add("leaving");
  el.style.pointerEvents = "none";
  el.inert = true; // out of focus order and the accessibility tree while it fades
  window.setTimeout(() => el.remove(), ms);
}

const POPUPS = ".arr-menu, .popover, .pr-popup, .dv-menu, .rec-pop, .kbd-panel, .bounce-progress";
let lastPointer = { x: 0, y: 0 };

/**
 * Popups (menus, popovers, context menus) grow out of the place the person pressed: transform-origin is the
 * last pointer position clamped into the popup, so a menu scales from its anchor. The keyframes live in CSS.
 */
export function installPopupMotion(): void {
  window.addEventListener(
    "pointerdown",
    (e) => {
      lastPointer = { x: e.clientX, y: e.clientY };
    },
    true,
  );
  const origin = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const x = Math.min(r.width, Math.max(0, lastPointer.x - r.left));
    const y = Math.min(r.height, Math.max(0, lastPointer.y - r.top));
    el.style.transformOrigin = `${x}px ${y}px`;
  };
  new MutationObserver((records) => {
    for (const rec of records)
      rec.addedNodes.forEach((n) => {
        if (n instanceof HTMLElement && n.matches(POPUPS)) origin(n);
      });
  }).observe(document.body, { childList: true });
}
