import { expect, test } from "vitest";
import { mountLanguage } from "../../src/i18n/siteLanguage";
import { categories, appDescriptions, examples } from "../../src/i18n/gallery";
import apps from "../../src/data/apps.json";
import { demos } from "../../src/data/demos";

test("every published card and activity has Traditional Chinese copy", () => {
  for (const app of apps) {
    expect(appDescriptions[app.slug].en).toBeTruthy();
    expect(appDescriptions[app.slug].zh).toBeTruthy();
    expect(categories[app.category]).toBeTruthy();
  }
  for (const demo of demos) {
    for (const lang of ["en", "zh"] as const) {
      expect(examples[demo.slug].title[lang]).toBeTruthy();
      expect(examples[demo.slug].blurb[lang]).toBeTruthy();
    }
  }
});

test("switching languages updates accessible text and preserves input state", () => {
  const group = document.createElement("div");
  group.innerHTML =
    '<button aria-controls="choices"><span data-zh="繁中">EN</span></button><div role="group" id="choices" hidden><button lang="zh-Hant">繁中</button><button lang="en">EN</button></div><p data-zh="樂器">Instruments</p><input value="piano" aria-label="Search" data-zh-label="搜尋">';
  document.body.append(group);
  const key = "audiorective.site.language";
  const previous = localStorage.getItem(key);
  const lang = document.documentElement.lang;
  try {
    localStorage.setItem(key, "zh-Hant");
    mountLanguage(group);
    const input = group.querySelector("input")!;
    expect(group.querySelector("p")!.textContent).toBe("樂器");
    expect(input.ariaLabel).toBe("搜尋");
    const trigger = group.querySelector("button")!;
    expect(trigger.textContent).toBe("繁中");
    trigger.click();
    expect(trigger.ariaExpanded).toBe("true");
    expect(document.activeElement?.getAttribute("lang")).toBe("zh-Hant");
    group.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(trigger.ariaExpanded).toBe("false");
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    group.querySelector<HTMLButtonElement>('[lang="en"]')!.click();
    expect(trigger.textContent).toBe("EN");
    expect(trigger.ariaExpanded).toBe("false");
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem(key)).toBe("en");
    expect(group.querySelector("p")!.textContent).toBe("Instruments");
    expect(input.ariaLabel).toBe("Search");
    expect(input.value).toBe("piano");
  } finally {
    group.remove();
    document.documentElement.lang = lang;
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
  }
});

/** Press an element as Safari does: a button takes no focus, so the focused element loses it with no next element. */
function safariPress(target: HTMLElement) {
  target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  (document.activeElement as HTMLElement | null)?.blur();
  if (target.checkVisibility()) target.click();
}

test("a choice tapped in Safari is applied, and a press outside still closes the menu", () => {
  const group = document.createElement("div");
  group.innerHTML =
    '<button aria-controls="choices">EN</button><div role="group" id="choices" hidden><button lang="zh-Hant">繁中</button><button lang="en">English</button></div>';
  const outside = document.createElement("button");
  document.body.append(group, outside);
  const key = "audiorective.site.language";
  const previous = localStorage.getItem(key);
  const lang = document.documentElement.lang;
  try {
    localStorage.setItem(key, "zh-Hant");
    mountLanguage(group);
    const trigger = group.querySelector("button")!;
    const panel = group.querySelector<HTMLElement>("#choices")!;
    trigger.click();
    safariPress(panel.querySelector('[lang="en"]')!);
    expect(document.documentElement.lang).toBe("en");
    expect(panel.hidden).toBe(true);

    trigger.click();
    safariPress(outside);
    expect(panel.hidden).toBe(true);
    trigger.click();
    outside.focus(); // Tab out of the menu
    expect(panel.hidden).toBe(true);
  } finally {
    group.remove();
    outside.remove();
    document.documentElement.lang = lang;
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
  }
});

test("the instrument language menu opens inside a modal guide, where a menu outside it would be inert", async () => {
  // The shared control files of the instrument apps sit next to the app folders.
  const file = "../../../instrument-language.ts";
  const { instrumentLanguage } = await import(/* @vite-ignore */ new URL(file, import.meta.url).href);
  const key = "test.instrument.language";
  const lang = document.documentElement.lang;
  const guide = document.createElement("dialog");
  guide.innerHTML = '<div class="intro"><button id="how">Help</button></div>';
  document.body.append(guide);
  guide.showModal();
  localStorage.setItem(key, "en");
  try {
    const labels = { en: "Language", zh: "語言", name: "繁體中文", short: "繁" };
    instrumentLanguage({ key, messages: { Help: "說明" }, labels, anchors: ".intro" });
    const control = guide.querySelector<HTMLButtonElement>(".instrument-language > button")!;
    control.click();
    const menu = guide.querySelector<HTMLElement>(".instrument-menu")!;
    expect(menu.matches(":popover-open")).toBe(true);
    expect(control.getAttribute("aria-expanded")).not.toBeNull();
    const chinese = [...menu.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent === "繁體中文")!;
    const box = chinese.getBoundingClientRect();
    expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(chinese);
    chinese.click();
    expect(menu.matches(":popover-open")).toBe(false);
    expect(document.documentElement.lang).toBe("zh-Hant");
    expect(localStorage.getItem(key)).toBe("zh-Hant");
    expect(guide.querySelector("#how")!.textContent).toBe("說明");
  } finally {
    guide.remove();
    localStorage.removeItem(key);
    document.documentElement.lang = lang;
  }
});
