// Skins are custom properties (skins/skins.css) on <html data-skin>. Canvas code cannot use var(), so it reads a token through `token()`
// (cached per skin, cleared on a skin change), which means a skin change repaints at the next frame.
import { swap } from "./motion";
import type { SkinId } from "./settings";

let cache = new Map<string, string>();

/** `animate`: crossfade the page (view transition), or ease the colour tokens where the browser has none; the first call at start does not */
export function applySkin(skin: SkinId, animate = false) {
  const set = () => {
    document.documentElement.dataset.skin = skin;
    cache = new Map();
  };
  if (!animate) return set();
  swap("page", set);
}

export function token(name: string): string {
  let v = cache.get(name);
  if (v === undefined) {
    v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    cache.set(name, v);
  }
  return v;
}
export const deckColor = (id: "A" | "B") => token(id === "A" ? "--deck-a" : "--deck-b");
export const cueColor = (slot: number) => token(`--cue-${slot + 1}`);
