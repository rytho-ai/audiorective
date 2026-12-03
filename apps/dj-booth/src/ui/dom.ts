// ui/dom.ts: a tiny element builder and time formatting. No framework: a view is a function that builds elements once and updates
// them from cells and the frame loop.
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;
type Child = Node | string | null | undefined | false;

/** `h("button", { class: "btn", onclick: fn, "aria-label": "Play" }, "Play")`. Keys starting "on" are event listeners. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const NS = "http://www.w3.org/2000/svg";
/** SVG element builder with the same shape as `h`. */
export function svg(tag: string, attrs: Record<string, string | number> = {}, ...children: Node[]): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) el.append(c);
  return el;
}

/** Set text only when it changed: frame loops call this every frame and must not touch the DOM for nothing. */
export function setText(el: Node, text: string) {
  if (el.textContent !== text) el.textContent = text;
}
export function setAttr(el: Element, name: string, value: string) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** m:ss.s, or m:ss with `tenths` false; negative values read as 0 */
export function fmtTime(seconds: number, tenths = true): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return tenths ? `${m}:${rest.toFixed(1).padStart(4, "0")}` : `${m}:${String(Math.floor(rest)).padStart(2, "0")}`;
}
export const fmtBpm = (bpm: number | null, digits = 1) => (bpm === null ? "—" : bpm.toFixed(digits));
