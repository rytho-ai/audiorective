/** View preferences that are not part of a patch (like the cable style): whether tooltips show. Persisted in the browser. */
export interface ViewPrefs {
  tooltips: boolean;
}
const KEY = "rack:view";
function load(): ViewPrefs {
  try {
    return { tooltips: true, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<ViewPrefs>) };
  } catch {
    return { tooltips: true };
  }
}
export const viewPrefs: ViewPrefs = load();
const subs = new Set<() => void>();
export function setViewPrefs(p: Partial<ViewPrefs>) {
  Object.assign(viewPrefs, p);
  try {
    localStorage.setItem(KEY, JSON.stringify(viewPrefs));
  } catch {
    /* storage can be blocked; the preference still applies for this visit */
  }
  for (const s of subs) s();
}
export function onViewPrefs(fn: () => void) {
  subs.add(fn);
  return () => subs.delete(fn);
}
