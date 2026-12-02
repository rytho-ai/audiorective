/** Tiny DOM helper shared by every view: h("div", { class: "x", onclick }, children...) */
type Attrs = Record<string, unknown>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === "text") el.textContent = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c != null && c !== false) el.append(c);
  return el;
}

/** Collects disposers; call the returned function once to run them all. */
export function disposer(): { add(fn: () => void): void; run(): void } {
  const fns: Array<() => void> = [];
  return {
    add: (fn) => void fns.push(fn),
    run: () => {
      for (const fn of fns.splice(0).reverse()) fn();
    },
  };
}
