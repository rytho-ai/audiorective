import { tk } from "../i18n";

/** the skins, in menu order; their names are strings (`skin.<id>`) */
export const SKINS = [
  { id: "alu" },
  { id: "vintage" },
  { id: "minimal" },
  { id: "muted" },
  { id: "brass" },
  { id: "navy" },
  { id: "dmuted" },
] as const;
export type SkinId = (typeof SKINS)[number]["id"];
const KEY = "rack:skin";
const subs = new Set<(id: SkinId) => void>();

export const skinName = (id: SkinId) => tk(`skin.${id}`);

export function savedSkin(): SkinId {
  try {
    const s = localStorage.getItem(KEY);
    if (SKINS.some((k) => k.id === s)) return s as SkinId;
  } catch {
    /* storage can be blocked; the default skin is fine */
  }
  return "alu";
}
/** the skin on the page now (the root attribute is what the CSS reads) */
export function currentSkin(): SkinId {
  const s = document.documentElement.dataset.skin;
  return SKINS.some((k) => k.id === s) ? (s as SkinId) : "alu";
}
/** a skin changes materials only: it sets one attribute on the root and never touches the patch or the audio */
export function setSkin(id: SkinId) {
  document.documentElement.dataset.skin = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignore */
  }
  for (const s of subs) s(id);
}
/** called after every `setSkin`, from the toolbar's menu or from Settings, so each place that shows the skin follows */
export function onSkin(fn: (id: SkinId) => void) {
  subs.add(fn);
  return () => subs.delete(fn);
}
