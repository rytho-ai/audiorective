import { expect, test } from "vitest";
import { mountLanguage } from "../../src/components/siteLanguage";
import { categories, appDescriptions, examples } from "@audiorective/i18n/web/gallery";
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
