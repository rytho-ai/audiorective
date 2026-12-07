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
/** a skin changes materials only: it sets one attribute on the root and never touches the patch or the audio */
export function setSkin(id: SkinId) {
  document.documentElement.dataset.skin = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* ignore */
  }
}
