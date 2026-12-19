/**
 * The page's fixed elements: the `$` selector helper and the score's host elements.
 *
 * Reads: index.html.
 */

export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
export const wrap = $("#wrap");
export const scoreHost = $("#score");
export const overlay = $("#overlay");
