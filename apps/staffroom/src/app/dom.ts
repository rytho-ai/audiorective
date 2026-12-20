/**
 * The page's fixed elements: the `$` selector helper and the score's host elements.
 *
 * Reads: index.html.
 */

/** Text made safe to place inside HTML markup or a quoted attribute. */
export const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
export const wrap = $("#wrap");
export const scoreHost = $("#score");
export const overlay = $("#overlay");
