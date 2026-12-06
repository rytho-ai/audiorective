export const SKINS = [
  { id: "alu", name: "Aluminium" },
  { id: "vintage", name: "Vintage" },
  { id: "minimal", name: "Minimal" },
  { id: "muted", name: "Muted" },
  { id: "brass", name: "Brass" },
  { id: "navy", name: "Navy" },
  { id: "dmuted", name: "Muted dark" },
] as const;
export type SkinId = (typeof SKINS)[number]["id"];
const KEY = "rack:skin";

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
