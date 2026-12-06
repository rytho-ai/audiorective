/** How cables are drawn: a view preference (not part of the patch). Persisted in the browser. */
export interface CableStyle {
  /** 0.2..1 */
  opacity: number;
  /** 0 (long sag) .. 1 (taut); the design draws 0.55 */
  tension: number;
  /** show the signal level as a bright core on each cable */
  level: boolean;
}
const KEY = "rack:cables";
const defaults: CableStyle = { opacity: 1, tension: 0.55, level: true };

function load(): CableStyle {
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<CableStyle>) };
  } catch {
    return { ...defaults };
  }
}
export const cableStyle: CableStyle = load();
const subs = new Set<() => void>();
export function setCableStyle(patch: Partial<CableStyle>) {
  Object.assign(cableStyle, patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(cableStyle));
  } catch {
    /* storage can be blocked; the style still applies for this visit */
  }
  for (const s of subs) s();
}
export function onCableStyle(fn: () => void) {
  subs.add(fn);
  return () => subs.delete(fn);
}
