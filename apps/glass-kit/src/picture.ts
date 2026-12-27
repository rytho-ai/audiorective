/** High or low picture quality. Whoever looks decides, with one button that all glass apps share; the picture never changes its quality by itself. */

export type Picture = "high" | "low";
/** The share of the full resolution. */
export const RESOLUTION = { high: 1, low: 0.6 } satisfies Record<Picture, number>;
const KEY = "audiorective.glass.picture";

/** Makes `button` switch between high (pressed) and low, and calls `apply` now and at every change. The choice is kept for the next visit and the other apps. */
export function pictureButton(button: HTMLButtonElement, apply: (picture: Picture) => void): void {
  let now: Picture = "high";
  try {
    if (localStorage.getItem(KEY) === "low") now = "low";
  } catch {
    // a browser may keep the page from remembering
  }
  const show = () => {
    button.setAttribute("aria-pressed", String(now === "high"));
    apply(now);
  };
  button.onclick = () => {
    now = now === "high" ? "low" : "high";
    try {
      localStorage.setItem(KEY, now);
    } catch {
      // then it holds for this visit
    }
    show();
  };
  show();
}
