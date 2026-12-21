#!/usr/bin/env node
/**
 * The language of the REAL Staffroom page (headless Chrome on the running dev server): the default follows the browser language,
 * the switch in the top bar redraws everything in place (nothing of the other language stays on screen, the piece is untouched),
 * the choice survives a reload, and no label is cut off or runs past the window in either language.
 *
 * "Nothing of the other language" is checked by reading the page: in English no visible text or tooltip may hold a Chinese character,
 * after a switch to Chinese no visible text may equal an English-only message of the catalogue (read from the dev server's own modules).
 * Menus and dialogs are opened and scanned too. SHOTS_DIR saves screenshots (1440 px English and Chinese, 390 px, the switch open).
 *
 * The test machine may have no audio device, so the page's AudioContext clock is replaced by a wall clock (no sound is made).
 * Needs the dev server (`pnpm --filter @audiorective/staffroom dev`, port 5431) and Chrome (PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, default
 * /usr/bin/google-chrome). STAFFROOM_URL overrides the page address.
 */
import { chromium } from "playwright";

const pageUrl = process.env.STAFFROOM_URL ?? "http://127.0.0.1:5431/?t=demo";
const shots = process.env.SHOTS_DIR;
let failed = 0;
async function step(name, run) {
  try {
    await run();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

try {
  const probe = await fetch(pageUrl);
  if (!probe.ok) throw new Error(String(probe.status));
} catch (error) {
  console.error(`The page ${pageUrl} is not reachable (${error.message}). Start the dev server: pnpm --filter @audiorective/staffroom dev`);
  process.exit(2);
}

const wallClock = () => {
  const t0 = performance.now();
  Object.defineProperty(AudioContext.prototype, "currentTime", { get: () => (performance.now() - t0) / 1000, configurable: true });
  Object.defineProperty(AudioContext.prototype, "state", { get: () => "running", configurable: true });
  AudioContext.prototype.resume = () => Promise.resolve();
};

/** Runs in the page: every visible text and tooltip / aria-label / placeholder that holds a Chinese character. */
const scanCjk = () => {
  // the full-width plus on the add-measure button is a symbol, not text
  const re = /[　-〿㐀-鿿＀-＊，-￯]/;
  const shown = (el) => !!el && el.checkVisibility({ visibilityProperty: true });
  const hits = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || ["SCRIPT", "STYLE"].includes(el.tagName)) continue;
    // the language switch names each language in its own words
    if (el.closest("#langMenu")) continue;
    if (re.test(n.textContent ?? "") && shown(el)) hits.push(`text: ${n.textContent.trim()}`);
  }
  for (const el of document.body.querySelectorAll("[title], [aria-label], [placeholder]"))
    for (const attr of ["title", "aria-label", "placeholder"]) {
      const v = el.getAttribute(attr);
      if (v && re.test(v) && !el.closest("#langMenu")) hits.push(`${attr}: ${v}`);
    }
  return hits;
};
/** Runs in the page: a visible text or tooltip that equals one of `englishOnly` (an English message whose Chinese text differs). */
const scanEnglish = (englishOnly) => {
  const set = new Set(englishOnly);
  const hits = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = (n.textContent ?? "").trim();
    const el = n.parentElement;
    if (set.has(text) && el.checkVisibility({ visibilityProperty: true }) && !el.closest("#langMenu")) hits.push(`text: ${text}`);
  }
  for (const el of document.body.querySelectorAll("[title], [aria-label], [placeholder]"))
    for (const attr of ["title", "aria-label", "placeholder"]) {
      const v = (el.getAttribute(attr) ?? "").trim();
      if (set.has(v)) hits.push(`${attr}: ${v}`);
    }
  return hits;
};
/** Runs in the page: horizontal page scroll, and visible labels whose text is cut by their own box. */
const scanFit = () => {
  const out = { pageScroll: document.documentElement.scrollWidth > window.innerWidth + 1, clipped: [] };
  for (const el of document.body.querySelectorAll("button, span, b, label, h3, p, em, small, a, li, kbd, output")) {
    if (!el.checkVisibility?.({ visibilityProperty: true })) continue;
    if (![...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
    const cs = getComputedStyle(el);
    if ((cs.overflowX !== "visible" || cs.textOverflow === "ellipsis") && el.scrollWidth > el.clientWidth + 1)
      out.clipped.push(`${el.tagName.toLowerCase()}: ${el.textContent.trim().slice(0, 40)}`);
  }
  return out;
};

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});

/** The side panel on its Settings tab: opened with the gear, or switched to when it is open on another tab; waits for it to be out. */
async function openSettings(page) {
  if ((await page.getAttribute("#dock", "data-open")) !== "true") await page.locator("#settingsBtn").click();
  else await page.locator("#tabSettings").click();
  await page.waitForTimeout(350);
}

/** A page in a fresh browser profile with the given language and width, loaded and ready. */
async function open(locale, width = 1440, height = 900, query = "") {
  const context = await browser.newContext({ viewport: { width, height }, locale });
  await context.addInitScript(wallClock);
  await context.addInitScript(() => localStorage.getItem("first-play:staffroom") ?? localStorage.setItem("first-play:staffroom", "seen"));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`      page error: ${e.message}`));
  await page.goto(query ? `${pageUrl.split("?")[0]}${query}` : pageUrl);
  await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 60000 });
  return { context, page, h: (fn, arg) => page.evaluate(fn, arg) };
}
const shot = async (page, name, options = {}) => {
  if (!shots) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${shots}/${name}.png`, ...options });
};
/** Open every menu and the analysis dialog in turn (select a note first so the note menus are enabled) and scan each with `scan`. */
async function scanEverywhere(page, h, scan, arg) {
  const hits = [];
  const add = async (where) => (await h(scan, arg)).forEach((x) => hits.push(`${where}: ${x}`));
  // the panel starts closed, so the score's place is the same for every menu below (an open panel narrows the score)
  if ((await page.getAttribute("#dock", "data-open")) === "true") {
    await page.locator("#dockClose").click();
    await page.waitForTimeout(400);
  }
  await add("page");
  const at = await h(() => {
    const hit = window.__score.layout.hits.find((x) => !x.rest);
    const box = document.getElementById("wrap").getBoundingClientRect();
    return { x: box.left + hit.x, y: box.top + hit.ys[0] };
  });
  await page.mouse.click(at.x, at.y);
  await add("note selected");
  // the choices folded away (More, the metronome popover, settings, a part's instrument menu) are scanned open, too
  for (const id of [
    "markBtn",
    "dynBtn",
    "meterBtn",
    "keyBtn",
    "repBtn",
    "voiceBtn",
    "newBtn",
    "settingsBtn",
    "historyBtn",
    "metroMenuBtn",
    "pickerBtn",
  ]) {
    await page.mouse.click(at.x, at.y); // closing a menu by clicking elsewhere also deselects: select again
    if (id === "repBtn" && (await page.getAttribute("#moreSettingsBtn", "aria-expanded")) !== "true") await page.locator("#moreSettingsBtn").click();
    await page.locator(id === "pickerBtn" ? "#mixer .picker >> nth=0" : `#${id}`).click();
    await add(id);
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    if ((await page.getAttribute("#dock", "data-open")) === "true") await page.locator("#dockClose").click(); // the panel opened by the gear or History
  }
  await page.mouse.click(at.x, at.y);
  await page.locator("#meterBtn").click();
  await page.locator("#meterMenu [data-analysis]").click();
  await page.locator("#analysisText").fill('{"key":{"tonic":"D","mode":"major","confidence":0.8}}');
  await add("analysis dialog");
  await page.locator("#analysisCancel").click();
  await openSettings(page);
  await page.locator("#extToggle").click(); // failing to connect shows a status and a hint
  await page.waitForTimeout(400);
  await add("settings with the agent on");
  await page.locator("#extHowBtn").click();
  await add("how to connect");
  await page.locator("#tabAgent").click();
  await add("agent tab");
  await page.locator("#tabSettings").click();
  await page.locator("#extToggle").click();
  await page.locator("#dockClose").click();
  return hits;
}

try {
  await step("the browser language chooses the first language: zh-TW Chinese, en-US and fr-FR English", async () => {
    for (const [locale, want] of [
      ["zh-TW", "zh-Hant"],
      ["zh-HK", "zh-Hant"],
      ["en-US", "en"],
      ["fr-FR", "en"],
    ]) {
      const { context, h } = await open(locale);
      const got = await h(() => document.documentElement.lang);
      await context.close();
      expect(got === want, `${locale} opened in ${got}, wanted ${want}`);
    }
  });

  let english;
  await step("English: nothing is Chinese on the page, in any menu or in the analysis dialog", async () => {
    english = await open("en-US");
    const { page, h } = english;
    expect((await h(() => document.querySelector(".title").textContent)) === "Little Study", "the piece title is not English");
    await shot(page, "en-1440", { fullPage: true });
    const hits = await scanEverywhere(page, h, scanCjk);
    expect(!hits.length, `Chinese on the English page:\n      ${hits.slice(0, 12).join("\n      ")}`);
  });

  await step("English: no label is cut off and the page does not scroll sideways, at 1440 px", async () => {
    const r = await english.h(scanFit);
    expect(!r.pageScroll, "the page scrolls sideways");
    expect(!r.clipped.length, `cut labels: ${r.clipped.join(" | ")}`);
  });

  await step("the switch lists both languages, marks the one in use, and a click changes everything at once", async () => {
    const { page, h } = english;
    await openSettings(page);
    const items = await h(() =>
      [...document.querySelectorAll("#langMenu [data-lang]")].map((b) => [b.dataset.lang, b.textContent, b.getAttribute("aria-checked")]),
    );
    expect(
      JSON.stringify(items) ===
        JSON.stringify([
          ["en", "English", "true"],
          ["zh-Hant", "繁體中文", "false"],
        ]),
      JSON.stringify(items),
    );
    expect((await page.getAttribute("#settingsBtn", "aria-expanded")) === "true", "the button does not say it is open");
    await shot(page, "en-1440-switch-open", { clip: { x: 800, y: 0, width: 640, height: 170 } });
    const before = await h(() => window.__score.project.tracks.flatMap((t) => t.clips).reduce((n, c) => n + c.midi.notes.value.length, 0));
    await page.locator('#langMenu [data-lang="zh-Hant"]').click();
    expect((await h(() => document.documentElement.lang)) === "zh-Hant", "lang attribute did not change");
    expect((await h(() => document.querySelector(".title").textContent)) === "小練習曲", "an untouched template title does not follow the language");
    expect((await h(() => document.querySelector('[data-mode="propose"]').textContent)) === "先提議", "the agent panel was not redrawn");
    expect((await h(() => document.querySelector(".picker").textContent.trim())) === "長笛", "the part list was not redrawn");
    expect((await page.getAttribute("#dock", "data-open")) === "true", "the panel closed on a language choice");
    const after = await h(() => window.__score.project.tracks.flatMap((t) => t.clips).reduce((n, c) => n + c.midi.notes.value.length, 0));
    expect(after === before, `the switch changed the notes: ${before} -> ${after}`);
    expect((await h(() => window.__score.project.cells.historyEntries.value.length)) === 0, "the switch made an undo step");
    await shot(page, "zh-1440-after-switch", { fullPage: true });
  });

  await step("after the switch no visible text is still English (menus and the dialog included)", async () => {
    const { page, h } = english;
    const catalogue = await h(async () => {
      const [{ en }, { zh }] = await Promise.all([import("/src/i18n/en.ts"), import("/src/i18n/zh.ts")]);
      return Object.entries(en)
        .filter(
          ([id, m]) => typeof m === "string" && m !== zh[id] && !/\{/.test(m) && !/<[a-z]/.test(m) && m.length > 3 && !/^[A-Z]\.[A-Z]\./.test(m),
        ) // music terms such as D.S. al Coda read the same in both
        .map(([, m]) => m);
    });
    const hits = await scanEverywhere(page, h, scanEnglish, catalogue);
    expect(!hits.length, `English left on the Chinese page:\n      ${hits.slice(0, 12).join("\n      ")}`);
  });

  await step("an edit made after the switch is labelled in the new language, and the history keeps the old ones as they were", async () => {
    const { page, h } = english;
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    await page.locator("#addBar").click();
    const label = await h(() => window.__score.project.cells.historyEntries.value[0].label);
    expect(label === "加一小節", `label: ${label}`);
  });

  await step(
    "the history list follows the language: labels made in Chinese read in English after a switch, and back, stored text untouched",
    async () => {
      const { page, h } = english;
      const lines = () => h(() => [...document.querySelectorAll("#history li span:nth-child(2)")].map((e) => e.textContent.trim()));
      const stored = () => h(() => window.__score.project.cells.historyEntries.value.map((e) => e.label));
      const zhLabel = (await stored())[0];
      expect((await lines())[0].startsWith(zhLabel), `the Chinese line: ${JSON.stringify(await lines())}`);
      await openSettings(page);
      await page.locator('#langMenu [data-lang="en"]').click();
      const inEnglish = await lines();
      expect(/^[\x00-\x7f]+$/.test(inEnglish[0]), `after the switch to English the history still says: ${JSON.stringify(inEnglish)}`);
      expect((await stored())[0] === zhLabel, "the switch rewrote the stored label");
      await page.locator("#addBar").click(); // made in English
      expect(/^[\x00-\x7f]+$/.test((await lines())[0]), "an English edit shows no English");
      await openSettings(page);
      await page.locator('#langMenu [data-lang="zh-Hant"]').click();
      const back = await lines();
      expect(
        back.every((l) => !/^[\x00-\x7f]+$/.test(l)),
        `back in Chinese the history still says: ${JSON.stringify(back)}`,
      );
    },
  );

  await step("the choice is saved and survives a reload, even in a browser whose language is English", async () => {
    const { page, h } = english;
    expect((await h(() => localStorage.getItem("staffroom.language"))) === "zh-Hant", "not saved");
    await page.reload();
    await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 60000 });
    expect((await h(() => document.documentElement.lang)) === "zh-Hant", "the reload went back to English");
    expect((await h(() => document.querySelector(".title").textContent)) === "小練習曲", "the title is not Chinese after the reload");
    await openSettings(page);
    await page.locator('#langMenu [data-lang="en"]').click();
    expect((await h(() => localStorage.getItem("staffroom.language"))) === "en", "the switch back was not saved");
    expect((await h(() => document.querySelector(".title").textContent)) === "Little Study", "back in English the title is not English");
    await english.context.close();
  });

  let chinese;
  await step("Chinese at 1440 px: no label is cut off and the page does not scroll sideways", async () => {
    chinese = await open("zh-TW");
    await shot(chinese.page, "zh-1440", { fullPage: true });
    const r = await chinese.h(scanFit);
    expect(!r.pageScroll, "the page scrolls sideways");
    expect(!r.clipped.length, `cut labels: ${r.clipped.join(" | ")}`);
    await chinese.context.close();
  });

  await step("English at 390 px: the page does not scroll sideways and the switch is reachable", async () => {
    const { context, page, h } = await open("en-US", 390, 844);
    await shot(page, "en-390", { fullPage: true });
    const r = await h(scanFit);
    expect(!r.pageScroll, "the page scrolls sideways");
    expect(!r.clipped.length, `cut labels: ${r.clipped.join(" | ")}`);
    await openSettings(page);
    const box = await page.locator("#dock").boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390, `the side panel leaves the window: ${JSON.stringify(box)}`);
    expect(await page.locator('#langMenu [data-lang="zh-Hant"]').isVisible(), "the language choice is not reachable");
    await shot(page, "en-390-switch-open", { clip: { x: 0, y: 0, width: 390, height: 340 } });
    await context.close();
  });

  // The tool palette is one row at 1440 px for every template in both languages, with controls no smaller than 28 px; at 390 px it is
  // still one row (it scrolls sideways), and the "More" menu opens under its button and answers the keyboard.
  const TEMPLATES = ["demo", "piano", "waltz", "dscoda", "jig", "satb", "quartet", "winds", "guitar", "rock"];
  const rowsOf = () => {
    const pal = document.querySelector(".palette");
    const tools = [...pal.querySelectorAll(".tool")].filter((e) => e.offsetParent && !e.closest(".menu"));
    return {
      rows: new Set(tools.map((e) => Math.round(e.getBoundingClientRect().top))).size,
      small: tools
        .filter((e) => e.getBoundingClientRect().width < 28 || e.getBoundingClientRect().height < 28)
        .map((e) => e.id || e.dataset.dur || e.dataset.acc),
      scrolls: pal.scrollWidth > pal.clientWidth + 1 ? `${pal.scrollWidth}>${pal.clientWidth}` : false,
    };
  };
  for (const [locale, name] of [
    ["en-US", "English"],
    ["zh-TW", "Chinese"],
  ]) {
    await step(`${name}: the palette is one row at 1440 px for every template, and at 390 px`, async () => {
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
      ]) {
        for (const id of TEMPLATES) {
          const { context, page, h } = await open(locale, width, height, `?t=${id}`);
          const r = await h(rowsOf);
          expect(r.rows === 1, `${id} at ${width}: the palette has ${r.rows} rows`);
          expect(!r.small.length, `${id} at ${width}: controls under 28 px: ${r.small.join(", ")}`);
          if (width === 1440) expect(!r.scrolls, `${id} at 1440: the palette needs to scroll sideways (${r.scrolls})`);
          await context.close();
        }
      }
    });
  }
  // The tool row is never clipped: at 1280, 1366 and 1440 px, in both languages and for every template, every tool (the last one is
  // redo) lies inside the row and the row does not scroll. Below 1440 px the row may wrap onto a second line; it may not lose a tool.
  for (const [locale, name] of [
    ["en-US", "English"],
    ["zh-TW", "Chinese"],
  ]) {
    await step(`${name}: the tool row is whole at 1280, 1366 and 1440 px for every template`, async () => {
      for (const width of [1280, 1366, 1440]) {
        for (const id of TEMPLATES) {
          const { context, h } = await open(locale, width, 900, `?t=${id}`);
          const r = await h(() => {
            const pal = document.querySelector(".palette");
            const box = pal.getBoundingClientRect();
            const tools = [...pal.querySelectorAll(".tool")].filter((e) => e.offsetParent && !e.closest(".menu"));
            const outside = tools.filter((e) => {
              const b = e.getBoundingClientRect();
              return b.left < box.left - 0.5 || b.right > box.right + 0.5 || b.top < box.top - 0.5 || b.bottom > box.bottom + 0.5;
            });
            const redo = document.getElementById("redoMineTool").getBoundingClientRect();
            return {
              scrolls: pal.scrollWidth > pal.clientWidth + 1,
              outside: outside.map((e) => e.id || e.dataset.dur || e.dataset.acc),
              redoIn: redo.width > 0 && redo.right <= box.right + 0.5 && redo.left >= box.left,
              page: document.documentElement.scrollWidth > innerWidth + 1,
            };
          });
          const where = `${id} at ${width}`;
          expect(!r.scrolls, `${where}: the tool row scrolls`);
          expect(!r.outside.length, `${where}: tools outside the row: ${r.outside.join(", ")}`);
          expect(r.redoIn, `${where}: redo is not fully inside the row`);
          expect(!r.page, `${where}: the page scrolls sideways`);
          await context.close();
        }
      }
    });
  }
  await step("the More menu opens under its button, is closed by Escape, and its items work from the keyboard", async () => {
    const { context, page, h } = await open("en-US", 1440, 900, "?t=rock");
    await page.locator("#moreBtn").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    const first = await h(() => document.activeElement?.dataset.dur);
    expect(first === "64", `focus did not go to the first item (${first})`);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    expect((await h(() => document.querySelector("[data-dur][aria-pressed=true]")?.dataset.dur)) === "32", "the 32nd note was not chosen");
    expect(!(await h(() => document.getElementById("moreMenu").classList.contains("on"))), "the menu stayed open after a choice");
    await page.locator("#moreBtn").click();
    const box = await page.locator("#moreMenu").boundingBox();
    const bar = await page.locator("#moreBtn").boundingBox();
    expect(box && bar && box.y >= bar.y + bar.height && box.x + box.width <= 1440, `the menu is not under its button: ${JSON.stringify([box, bar])}`);
    await page.keyboard.press("Escape");
    expect(
      (await h(() => [document.getElementById("moreMenu").classList.contains("on"), document.activeElement?.id])).join() === "false,moreBtn",
      "Escape did not close it and return to the button",
    );
    await context.close();
  });
} finally {
  await browser.close().catch(() => {});
}
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
