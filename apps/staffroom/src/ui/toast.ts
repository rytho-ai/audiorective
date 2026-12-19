/**
 * The toast at the bottom of the page.
 *
 * Reads: the #toast element.
 */

import { $ } from "../app/dom";

let toastTimer = 0;
export function toast(text: string) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("on"), 3400);
}
