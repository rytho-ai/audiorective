// The same small control works with HTML instruments, imperative panels and the React gallery.
// Each app owns its copy, preference key and mounting points. Keep audio and input nodes alive.
import { menusSupported, toggleMenu } from "./instrument-menu";
import "./instrument-language.css";

type Options = {
  key: string;
  messages: Record<string, string>;
  labels: { en: string; zh: string; name: string; short: string };
  anchors: string;
  format?: (source: string) => string | undefined;
  /** Start in the language of the browser. Default true; false starts in English until the person chooses. */
  followBrowser?: boolean;
};

export function instrumentLanguage({ key, messages, labels, anchors, format, followBrowser = true }: Options) {
  if (typeof document === "undefined") return (text: string) => text;
  const lang = () => document.documentElement.lang === "zh-Hant";
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(key);
  } catch {
    // Browser privacy settings can disable storage.
  }
  document.documentElement.lang =
    saved === "zh-Hant" || saved === "en" ? saved : followBrowser && /^zh\b/i.test(navigator.language) ? "zh-Hant" : "en";

  // Match numeric readouts separately from plain labels. The digits and units come from the engine.
  const formats = Object.entries(messages)
    .filter(([en]) => en.includes("{"))
    .map(([en, zh]) => {
      const keys: string[] = [];
      const parts = en.split(/(\{\w+\})/).map((part) => {
        if (!part.startsWith("{")) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        keys.push(part);
        return "([-+−]?[0-9]+(?:\\.[0-9]+)?)";
      });
      return { pattern: new RegExp("^" + parts.join("") + "$"), keys, zh };
    });
  function translate(text: string): string {
    if (!lang() || !/[A-Za-z]/.test(text)) return text;
    const source = text.trim().replace(/\s+/g, " ");
    let result = Object.hasOwn(messages, source) ? messages[source] : format?.(source);
    if (!result && /\d/.test(source)) {
      for (const { pattern, keys, zh } of formats) {
        const match = source.match(pattern);
        if (match) {
          result = zh.replace(/\{\w+\}/g, (name) => match[keys.indexOf(name) + 1]);
          break;
        }
      }
    }
    if (!result && / (?:·|→|＋) /.test(source)) {
      result = source
        .split(/( [·→＋] )/)
        .map((part) => translate(part))
        .join("");
    }
    return result ? text.replace(text.trim(), () => result) : text;
  }

  // Remember each node's source, including changes made by the app while Chinese is active.
  const original = new WeakMap<Node, Map<string, { en: string; shown: string }>>();
  function render(node: Node, attr: string, current: string) {
    const previous = original.get(node)?.get(attr);
    const en = previous?.shown === current ? previous.en : current;
    const shown = translate(en);
    if (shown === current) {
      if (previous && previous.shown !== current) original.get(node)?.delete(attr);
      return;
    }
    if (!original.has(node)) original.set(node, new Map());
    original.get(node)!.set(attr, { en, shown });
    if (node instanceof Element) node.setAttribute(attr, shown);
    else node.nodeValue = shown;
  }

  const attributes = ["aria-label", "aria-description", "aria-valuetext", "title", "placeholder", "alt", "label"];
  const excluded = "script, style, textarea, [contenteditable], [data-language-ignore], .instrument-language";
  function update(node: Node) {
    if (node instanceof Text) {
      if (!original.has(node) && (!lang() || !/[A-Za-z]/.test(node.data))) return;
      const el = node.parentElement;
      if (!el || el.closest(excluded)) return;
      // Options without explicit values inherit their text. Never change the instrument's stored selection.
      if (el instanceof HTMLOptionElement && !el.hasAttribute("value") && lang()) el.setAttribute("value", el.value);
      render(node, "", node.data);
    } else if (node instanceof Element && !node.matches(excluded)) {
      for (const attr of attributes) {
        const value = node.getAttribute(attr);
        if (value) render(node, attr, value);
      }
      node.childNodes.forEach(update);
    }
  }

  function sync() {
    document.querySelectorAll<HTMLButtonElement>(".instrument-language > button").forEach(label);
    update(document.body);
  }

  function label(control: HTMLButtonElement) {
    control.textContent = lang() ? labels.short : "EN";
    control.setAttribute("aria-label", (lang() ? labels.zh : labels.en) + ": " + (lang() ? labels.name : "English"));
  }

  function choose(value: string) {
    document.documentElement.lang = value;
    try {
      localStorage.setItem(key, value);
    } catch {
      /* Keep the choice for this visit. */
    }
    sync();
  }

  function mount(host: Element) {
    if (host.querySelector(":scope > .instrument-language")) return;
    const wrapper = document.createElement("span");
    wrapper.className = "instrument-language";
    const control = document.createElement("button");
    control.type = "button";
    wrapper.append(control);
    for (const event of ["pointerdown", "mousedown", "click", "keydown", "keyup", "input", "change", "touchstart"])
      wrapper.addEventListener(event, (e) => e.stopPropagation());
    if (menusSupported) {
      control.setAttribute("aria-haspopup", "listbox");
      control.setAttribute("aria-expanded", "false");
    }
    control.onclick = () => {
      // Without the Popover API the two languages simply alternate.
      if (!menusSupported) return choose(lang() ? "en" : "zh-Hant");
      toggleMenu(control, lang() ? labels.zh : labels.en, [
        { label: "English", selected: !lang(), choose: () => choose("en") },
        { label: labels.name, selected: lang(), choose: () => choose("zh-Hant") },
      ]);
    };
    const help = host.querySelector(":scope > #how");
    host.insertBefore(wrapper, help);
    label(control);
  }

  // Only visit newly rendered controls and changed strings, never poll the scene or replace markup.
  const observer = new MutationObserver((records) => {
    for (const change of records) {
      if (change.type === "childList") {
        for (const node of change.addedNodes) {
          if (node instanceof Element) {
            if (node.matches(anchors)) mount(node);
            node.querySelectorAll(anchors).forEach(mount);
          }
          update(node);
        }
      } else if (change.type === "attributes") {
        const el = change.target as Element;
        const name = change.attributeName!;
        const value = el.getAttribute(name);
        if (value && !el.closest(excluded)) render(el, name, value);
      } else update(change.target);
    }
  });
  document.querySelectorAll(anchors).forEach(mount);
  sync();
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributeFilter: attributes });
  return translate;
}
