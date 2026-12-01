// (i) Language: switch to English in the settings panel, visit every view / dock / side panel / dialog, and fail if any
// visible text node or tooltip / aria-label / placeholder still contains CJK (song data, the demo song and the native
// language name excepted). Then switch back to 繁體中文 and fail if a stale English catalogue string is still on screen.
// Also reports (and fails on) page-level horizontal overflow, and lists labels that clip. Controls are found by data-*
// hooks, never by their text. SHOTS_DIR saves i18n-en-*.png; WIDTH picks the viewport width (default 1440).
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assert, loadCatalogue, run, studioRoot } from "./lib.mjs";

const SHOTS = process.env.SHOTS_DIR;
const WIDTH = Number(process.env.WIDTH ?? 1440);
const CJK_RE = /[　-〿㐀-鿿＀-￯]+/g;

// Song data is not translated: every CJK run in the demo song / sound library source (comments dropped) is allowed,
// plus the native name of the language in the language picker.
const songRuns = new Set(["繁體中文"]);
for (const f of ["src/demo/song.ts", "src/demo/sounds.ts"]) {
  const code = readFileSync(resolve(studioRoot, f), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  for (const m of code.matchAll(CJK_RE)) songRuns.add(m[0]);
}
const allow = [...songRuns].sort((a, b) => b.length - a.length);

/** Runs in the page: every visible text node and visible tooltip-ish attribute with CJK left after removing allowed runs. */
const scanCjk = (allowList) => {
  const re = /[　-〿㐀-鿿＀-￯]/;
  const strip = (s) => allowList.reduce((acc, a) => acc.split(a).join(""), s);
  const shown = (el) => {
    const host = el.tagName === "OPTION" ? el.closest("select") : el;
    return !!host && host.checkVisibility({ visibilityProperty: true, opacityProperty: false });
  };
  const hits = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || ["SCRIPT", "STYLE", "TEXTAREA"].includes(el.tagName)) continue;
    const text = n.textContent ?? "";
    if (re.test(strip(text)) && shown(el)) hits.push(`text: ${text.trim()}`);
  }
  for (const el of document.body.querySelectorAll("[title], [aria-label], [placeholder], [alt]")) {
    for (const attr of ["title", "aria-label", "placeholder", "alt"]) {
      const v = el.getAttribute(attr);
      if (v && re.test(strip(v)) && shown(el)) hits.push(`${attr}: ${v}`);
    }
  }
  return hits;
};

/** Runs in the page: stale English: a visible text equal to an English-only catalogue message. */
const scanEnglish = (englishOnly) => {
  const set = new Set(englishOnly);
  const shown = (el) => !!el && el.checkVisibility({ visibilityProperty: true });
  const hits = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = (n.textContent ?? "").trim();
    if (set.has(text) && shown(n.parentElement)) hits.push(`text: ${text}`);
  }
  for (const el of document.body.querySelectorAll("[title], [aria-label], [placeholder]"))
    for (const attr of ["title", "aria-label", "placeholder"]) {
      const v = (el.getAttribute(attr) ?? "").trim();
      if (set.has(v) && shown(el)) hits.push(`${attr}: ${v}`);
    }
  return hits;
};

/** Runs in the page: horizontal page scroll, and elements whose text is cut by their own box (overflow hidden / ellipsis). */
const scanFit = () => {
  const out = { pageScroll: document.documentElement.scrollWidth > window.innerWidth + 1, clipped: [] };
  for (const el of document.body.querySelectorAll("button, span, b, label, h1, h2, h3, p, em, small, div, a, li")) {
    if (!el.checkVisibility?.({ visibilityProperty: true })) continue;
    if (![...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
    const cs = getComputedStyle(el);
    const cuts = cs.overflowX !== "visible" || cs.textOverflow === "ellipsis";
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && cuts)
      out.clipped.push(
        `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}: "${el.textContent.trim().slice(0, 50)}" (${el.scrollWidth}>${el.clientWidth})`,
      );
    else {
      const r = el.getBoundingClientRect();
      // beyond the window's right edge, unless a horizontally scrolling container (mixer, arrangement) is meant to hold it
      const scrolls = (n) => {
        for (let e = n.parentElement; e && e !== document.body; e = e.parentElement) {
          const o = getComputedStyle(e).overflowX;
          if ((o === "auto" || o === "scroll") && e.scrollWidth > e.clientWidth) return true;
        }
        return false;
      };
      if (r.width > 0 && r.right > window.innerWidth + 1 && !scrolls(el))
        out.clipped.push(
          `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}: "${el.textContent.trim().slice(0, 50)}" beyond right edge (${Math.round(r.right)}>${window.innerWidth})`,
        );
    }
  }
  return out;
};

await run("i18n", async ({ newStudio, server }) => {
  const cat = await loadCatalogue(server);
  const englishOnly = [
    ...new Set(
      Object.entries(cat.en)
        .map(([, m]) => (typeof m === "string" ? m : m.other))
        .filter((m) => /[A-Za-z]{3}/.test(m) && !/[{}]/.test(m)),
    ),
  ];
  const zhValues = new Set(Object.values(cat.zh));
  // song data is in English too ("Strings" is a demo track): messages that are also literals of the demo song do not count
  const demoSource = ["src/demo/song.ts", "src/demo/sounds.ts"].map((f) => readFileSync(resolve(studioRoot, f), "utf8")).join("\n");
  const stale = englishOnly.filter((m) => !zhValues.has(m) && !demoSource.includes(`"${m}"`));
  const page = await newStudio({ project: null, lang: "en", viewport: { width: WIDTH, height: 900 } });
  const problems = [];
  const fitNotes = [];
  let shotN = 0;
  let states = 0;
  const shot = async (name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: resolve(SHOTS, `i18n-en-${WIDTH === 1440 ? "" : WIDTH + "-"}${String(++shotN).padStart(2, "0")}-${name}.png`) });
  };
  /** Scan the page as it is now; `name` says which state (also the screenshot name). */
  const check = async (name) => {
    await page.waitForTimeout(350); // let the motion settle
    states++;
    const hits = await page.evaluate(scanCjk, allow);
    for (const h of hits) problems.push(`[${name}] ${h}`);
    const fit = await page.evaluate(scanFit);
    if (fit.pageScroll) problems.push(`[${name}] the page scrolls horizontally`);
    for (const c of fit.clipped) fitNotes.push(`[${name}] ${c}`);
    await shot(name);
  };
  const side = async (kind) => {
    if ((await page.locator(".side").getAttribute("data-kind")) !== kind || (await page.locator(".side").getAttribute("data-open")) !== "true")
      await page.locator(`[data-side="${kind}"]`).click();
    await page.waitForFunction(
      (k) =>
        document.querySelector(".side").dataset.open === "true" &&
        document.querySelector(".side").dataset.kind === k &&
        document.querySelector(".side").getBoundingClientRect().width > 300,
      kind,
    );
  };
  const closeSide = async () => {
    if ((await page.locator(".side").getAttribute("data-open")) === "true")
      await page.locator(`[data-side="${await page.locator(".side").getAttribute("data-kind")}"]`).click();
    await page.waitForFunction(() => document.querySelector(".side").dataset.open === "false");
  };
  const dock = async (key) => {
    if ((await page.locator(`[data-dock-tab="${key}"]`).getAttribute("aria-pressed")) !== "true")
      await page.locator(`[data-dock-tab="${key}"]`).click();
    await page.waitForFunction(
      (k) =>
        document.querySelector(".dock").dataset.open === "true" &&
        document.querySelector(`[data-dock-tab="${k}"]`).getAttribute("aria-pressed") === "true",
      key,
    );
    await page.waitForTimeout(300);
  };
  const closeDock = async () => {
    const open = await page.evaluate(() => document.querySelector(".dock").dataset.open === "true");
    if (open) await page.locator('[aria-pressed="true"][data-dock-tab]').click();
    await page.waitForFunction(() => document.querySelector(".dock").dataset.open === "false");
  };
  const view = async (v) => {
    await page.locator(`[data-view="${v}"]`).click();
    await page.waitForFunction((x) => document.querySelector(`[data-view="${x}"]`).getAttribute("aria-pressed") === "true", v);
    await page.waitForTimeout(350);
  };
  const escape = async () => {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
  };

  // ---- live switch 繁體中文 -> English by a real click, with a dock and a side panel already open (nothing reloads)
  {
    const zhPage = await newStudio({ lang: "zh-Hant", viewport: { width: WIDTH, height: 900 } });
    const clip = zhPage.locator('.arr-clip[data-kind="midi"]').first();
    await clip.click({ position: { x: 14, y: 8 } });
    await zhPage.locator('[data-dock-tab="piano"]').click();
    await zhPage.locator('[data-side="settings"]').click();
    await zhPage.locator('[data-seg="language"]').waitFor();
    await zhPage.waitForFunction(
      () => document.querySelector(".side").getBoundingClientRect().width > 300 && document.querySelector(".dock").dataset.open === "true",
    );
    await zhPage.evaluate(() => (document.body.dataset.live = "1"));
    await zhPage.locator('[data-seg="language"] [data-value="en"]').click();
    await zhPage.waitForFunction(() => document.documentElement.lang === "en");
    await zhPage.waitForTimeout(600);
    assert.equal(await zhPage.evaluate(() => document.body.dataset.live), "1", "the page did not reload");
    const t = (sel) => zhPage.locator(sel).first().innerText();
    assert.equal(await t('[data-view="session"]'), cat.en["transport.view.session"], "view switch follows");
    assert.equal(await t('[data-dock-tab="piano"]'), cat.en["shell.dock.piano"], "dock tabs follow");
    assert.equal(await t('[data-role="file-menu"]'), cat.en["file.menu"], "file pill follows");
    assert.equal(await zhPage.locator('[data-seg="language"] [aria-pressed="true"]').getAttribute("data-value"), "en");
    assert.equal(await zhPage.evaluate(() => document.querySelector(".dock").dataset.open), "true", "the dock stays open");
    assert.equal(await zhPage.evaluate(() => document.querySelector(".side").dataset.kind), "settings", "the settings panel stays open");
    for (const h of await zhPage.evaluate(scanCjk, allow)) problems.push(`[live-switch] ${h}`);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await zhPage.screenshot({ path: resolve(SHOTS, `i18n-en-${WIDTH === 1440 ? "" : WIDTH + "-"}00-live-switch.png`) });
    }
    await zhPage.context().close();
  }

  // ---- start screen, empty list
  assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
  await check("start-empty");
  await page.locator('[data-role="start-new"]').click();
  await page.locator('[data-role="name-input"]').waitFor();
  await check("start-new-dialog");
  await page.locator('[data-role="prompt-ok"]').click();
  await page.waitForFunction(
    () => !document.body.dataset.start && !document.querySelector(".boot-overlay") && window.app.project.tracks.length === 0,
  );
  assert.equal(await page.evaluate(() => window.app.project.title), "Untitled");
  await view("arrange");
  await check("empty-project");

  // ---- project list over an open project, then the demo
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="file.projects"]').waitFor();
  await check("file-menu");
  await page.locator('.menu-item[data-cmd="file.projects"]').click();
  await page.waitForFunction(() => document.body.dataset.start === "open");
  await page.locator('[data-role="project-row"]').first().waitFor();
  await check("start-browse");
  await page.locator('[data-role="start-demo"]').click();
  await page.waitForFunction(
    () => !document.body.dataset.start && !document.querySelector(".boot-overlay") && window.app.project.tracks.length > 8,
    null,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(500);

  // ---- the three views
  await view("arrange");
  await check("arrange");
  await page.locator('[data-role="automation-toggle"]').first().click();
  await page.waitForTimeout(400);
  await check("arrange-automation");
  await page.locator('[data-role="automation-toggle"]').first().click();
  await view("session");
  await check("session");
  await page.locator('[data-role="capture-toggle"]').click();
  await page.waitForTimeout(300);
  await check("session-capture");
  await page.locator('[data-role="capture-toggle"]').click();
  await page.locator('[data-role="keyboard-toggle"]').click();
  await page.waitForTimeout(400);
  await check("session-keyboard");
  await page.locator('[data-role="keyboard-toggle"]').click();
  await view("mixer");
  await check("mixer");
  await page
    .locator('[data-role="add-bus"]')
    .first()
    .click()
    .catch(() => undefined);
  await page.waitForTimeout(300);
  await check("mixer-menus");
  await escape();

  // ---- docks (a MIDI clip, a drum clip and an audio clip selected in the arrangement)
  await view("arrange");
  const pick = async (kind, nth = 0) => {
    const clip = page.locator(`.arr-clip[data-kind="${kind}"]`).nth(nth);
    await clip.scrollIntoViewIfNeeded();
    await clip.click({ position: { x: 14, y: 8 } });
    await page.waitForTimeout(250);
  };
  await pick("midi", 0);
  await dock("piano");
  await check("dock-piano");
  await dock("steps");
  await check("dock-steps");
  await dock("pads"); // the pad bank and the activity log button at the right end of the strip
  await check("dock-pads");
  await dock("devices");
  await check("dock-devices");
  await pick("audio", 0);
  await dock("wave");
  await check("dock-wave");
  await dock("devices");
  await check("dock-devices-audio");
  await closeDock();

  // ---- side panels
  await side("assistant");
  await check("assistant");
  await side("browser");
  for (const tab of ["inst", "fx", "smp"]) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await check(`browser-${tab}`);
  }
  await side("settings");
  await page.waitForFunction(() => document.querySelector('[data-role="settings"]'));
  const sections = await page.evaluate(() => [...document.querySelectorAll("[data-section]")].map((s) => s.dataset.section));
  for (const id of sections) {
    await page.evaluate((i) => document.querySelector(`[data-section="${i}"]`).scrollIntoView({ block: "start" }), id);
    await check(`settings-${id}`);
  }
  await closeSide();

  // ---- transport: record popover, toast, inline edits, undo history, export, shortcut help
  await page.locator('[data-role="record-settings"]').click();
  await page.locator('[data-role="record-popover"]').waitFor();
  await check("record-popover");
  await escape();
  await page.locator('[data-counter="bpm"]').click();
  await page.locator("input.counter").fill("9999");
  await page.keyboard.press("Enter");
  await page.locator(".toast-host .toast").first().waitFor();
  await check("toast");
  await page.waitForTimeout(300);
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="history.open"]').click();
  await page.locator('[data-role="history-list"]').waitFor();
  await check("history");
  await escape();
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="export.open"]').click();
  await page.locator('[data-role="export-go"]').waitFor();
  await check("export-mix");
  await page.locator('[data-mode="stems"]').click();
  await check("export-stems");
  await page.locator('[data-role="export-cancel"]').click();
  await page.waitForTimeout(300);
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="help.toggle"]').click();
  await page.locator('[data-role="help-list"]').waitFor();
  await check("help");
  await escape();
  // a track name, the delete-row confirm on the start screen (the demo row is the open one: add a second project first)
  await page.locator('[data-role="file-menu"]').click();
  await page.locator('.menu-item[data-cmd="file.close"]').click();
  await page.waitForFunction(() => document.body.dataset.start === "open");
  await page.locator('[data-role="project-row"]').first().waitFor();
  await check("start-launch");
  await page.locator('[data-role="project-row"] [data-role="row-menu-button"]').first().click();
  await page.locator('[data-role="project-row"] [data-role="row-delete"]').first().click();
  await page.locator('[data-role="confirm-ok"]').waitFor();
  await check("start-delete-confirm");
  await page.locator('[data-role="confirm-cancel"]').click();
  await page.locator('[data-role="row-open"]').first().click();
  await page.waitForFunction(
    () => !document.body.dataset.start && !document.querySelector(".boot-overlay") && window.app.project.tracks.length > 8,
    null,
    { timeout: 60_000 },
  );

  // ---- the English pass is clean?
  const uniq = [...new Set(problems)];
  console.log(`English pass: ${states} states scanned, ${uniq.length} CJK / overflow problems`);
  if (fitNotes.length)
    console.log(`clipped or off-screen at ${WIDTH}px (${fitNotes.length}):\n  ` + [...new Set(fitNotes)].slice(0, 60).join("\n  "));
  assert.deepEqual(uniq, [], "CJK or overflow left in the English UI");

  // ---- the choice persists across a reload
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.booted && document.body.dataset.start === "open");
  assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
  assert.equal(await page.locator('[data-role="start-new"] b').innerText(), cat.translate("en", "start.action.new"));
  await page.locator('[data-role="row-open"]').first().click();
  await page.waitForFunction(
    () => !document.body.dataset.start && !document.querySelector(".boot-overlay") && window.app.project.tracks.length > 8,
    null,
    { timeout: 60_000 },
  );

  // ---- back to 繁體中文, live (no reload): the labels follow the catalogue and no English string is left behind
  await side("settings");
  await page.locator('[data-seg="language"] [data-value="zh-Hant"]').click();
  await page.waitForFunction(() => document.documentElement.lang === "zh-Hant");
  await page.waitForTimeout(500);
  const text = (sel) => page.locator(sel).first().innerText();
  assert.equal(await text('[data-view="arrange"]'), cat.translate("zh-Hant", "transport.view.arrange"), "view switch");
  assert.equal(await text('[data-dock-tab="piano"]'), cat.zh["shell.dock.piano"]);
  assert.equal(await text('[data-dock-tab="wave"]'), cat.zh["shell.dock.wave"]);
  assert.equal(await text('[data-role="file-menu"]'), cat.zh["file.menu"]);
  await check("zh-settings");
  await closeSide();
  await view("mixer");
  await view("session");
  await view("arrange");
  await dock("piano");
  // negative control: the CJK scanner really sees the Chinese UI (it would be vacuous if it never matched)
  const control = await page.evaluate(scanCjk, []);
  assert.ok(control.length > 60, `CJK scanner sees only ${control.length} strings on the Chinese UI`);
  console.log(`scanner control: ${control.length} CJK strings on the Chinese UI`);
  const staleHits = [];
  for (const [name, go] of [
    ["arrange", async () => view("arrange")],
    ["session", async () => view("session")],
    ["mixer", async () => view("mixer")],
    [
      "dock",
      async () => {
        await view("arrange");
        await dock("devices");
      },
    ],
  ]) {
    await go();
    await page.waitForTimeout(300);
    for (const h of await page.evaluate(scanEnglish, stale)) staleHits.push(`[zh ${name}] ${h}`);
  }
  assert.deepEqual([...new Set(staleHits)], [], "English strings left on screen after switching back to 繁體中文");
  console.log("zh pass: labels follow the catalogue and no stale English is on screen");
});
