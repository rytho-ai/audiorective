/**
 * The toast at the bottom of the page.
 *
 * Reads: the #toast element.
 */

import { $ } from "../app/dom";

let toastTimer = 0;
/** Show `text` for a few seconds; a `sticky` one stays until the next toast replaces it (for work that takes a while). */
export function toast(text: string, sticky = false) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(toastTimer);
  if (!sticky) toastTimer = window.setTimeout(() => el.classList.remove("on"), 3400);
}
