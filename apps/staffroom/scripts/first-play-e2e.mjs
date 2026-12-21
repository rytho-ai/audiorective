#!/usr/bin/env node
/**
 * Walks the guided first play in the REAL Staffroom page (headless Chrome on the running dev server) the way a person does it:
 * a first visit shows the cue, each of the five cues is completed with real clicks and keys (enter a note, change its pitch, play,
 * add a mark, download the score), the cue closes and does not come back after a reload, the "?" button and `?guide` bring it
 * back, and 略過 closes it for good. It runs at 1440 px and at 390 px wide.
 *
 * The test machine may have no audio device, so the page's AudioContext clock is replaced by a wall clock (no sound is made).
 * Needs the dev server (`pnpm --filter @audiorective/staffroom dev`, port 5431) and Chrome (PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, default
 * /usr/bin/google-chrome). STAFFROOM_URL overrides the page address; SHOT_DIR saves a screenshot of every cue there.
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const pageUrl = process.env.STAFFROOM_URL ?? "http://127.0.0.1:5431/?t=demo";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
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

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});

async function walk(width, height) {
  console.log(`\n--- ${width} px wide`);
  const context = await browser.newContext({ viewport: { width, height }, locale: "zh-TW" });
  await context.addInitScript(wallClock);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`      page error: ${e.message}`));
  const h = (fn, arg) => page.evaluate(fn, arg);
  const load = async (url = pageUrl) => {
    await page.goto(url);
    await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 60000 });
  };
  const cue = () => h(() => document.querySelector(".first-play strong")?.textContent ?? "");
  const waitCue = (n) =>
    page.waitForFunction((n) => document.querySelector(".first-play strong")?.textContent.startsWith(n + " / 5"), n, { timeout: 8000 });
  const shot = async (name) => {
    if (!shots) return;
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${shots}/${name}-${width}.png` });
  };
  /** The centre of the ring the cue draws, which must be on screen for a person to act on it. */
  const ring = async () => {
    const box = await page.locator(".fp-ring").boundingBox();
    expect(box && box.width > 0, "no ring drawn");
    expect(box.x >= 0 && box.y >= 0 && box.x < width && box.y < height, `ring outside the window: ${JSON.stringify(box)}`);
    return box;
  };

  await step("a first visit shows cue 1 of 5 with a ring and a card", async () => {
    await load();
    await waitCue(1);
    await ring();
    expect(await page.isVisible(".first-play aside"), "no card");
    expect((await page.textContent(".fp-skip")) === "略過", "skip label");
    await shot("1-enter-a-note");
  });

  await step("cue 1: click the empty bar's rest and press a letter; the note exists and cue 2 shows", async () => {
    const at = await h(() => {
      const hit = window.__score.layout.hits.find((x) => x.rest);
      const box = document.getElementById("wrap").getBoundingClientRect();
      return { x: box.left + hit.x, y: box.top + hit.ys[0] };
    });
    const before = await h(() => window.__score.project.tracks.flatMap((t) => t.clips).reduce((n, c) => n + c.midi.notes.value.length, 0));
    await page.mouse.click(at.x, at.y);
    expect((await cue()).startsWith("1 / 5"), "the cue moved on before a note was written");
    await page.keyboard.press("c");
    await waitCue(2);
    const after = await h(() => window.__score.project.tracks.flatMap((t) => t.clips).reduce((n, c) => n + c.midi.notes.value.length, 0));
    expect(after === before + 1, `notes ${before} -> ${after}`);
    await ring();
    await shot("2-change-the-pitch");
  });

  await step("cue 2: ArrowUp raises the note and cue 3 shows", async () => {
    await page.keyboard.press("ArrowUp");
    await waitCue(3);
    await ring();
    await shot("3-play");
  });

  await step("cue 3: a real click on play starts playback, and leaving the cue stops it and shows cue 4", async () => {
    await page.locator("#playBtn").click();
    await waitCue(4);
    expect(await h(() => window.__score.playback !== undefined), "no playback");
    await page
      .waitForFunction(() => document.getElementById("playBtn").getAttribute("aria-label") === "播放", null, { timeout: 2000 })
      .catch(() => expect(false, "playback keeps running past the play cue"));
    await ring();
    await shot("4-add-a-mark");
    await page.locator("#stopBtn").click();
  });

  await step("cue 4: the 記號 menu adds a staccato mark and cue 5 shows", async () => {
    await page.locator("#markBtn").click();
    await page.locator('#markMenu [data-mark="staccato"]').click();
    await waitCue(5);
    await ring();
    await shot("5-download-your-score");
  });

  await step("cue 5 points at the Download button; downloading a file finishes the guide, and it is remembered", async () => {
    // The ring follows its target from the next animation frame on, so give it a moment to move from cue 4's control.
    await page
      .waitForFunction(
        () => {
          const ring = document.querySelector(".fp-ring")?.getBoundingClientRect();
          const button = document.getElementById("downloadBtn")?.getBoundingClientRect();
          return (
            !!ring &&
            !!button &&
            Math.abs(ring.x + ring.width / 2 - (button.x + button.width / 2)) < 40 &&
            Math.abs(ring.y + ring.height / 2 - (button.y + button.height / 2)) < 40
          );
        },
        null,
        { timeout: 3000 },
      )
      .catch(() => {});
    const at = await ring();
    const button = await page.locator("#downloadBtn").boundingBox();
    expect(
      Math.abs(at.x + at.width / 2 - (button.x + button.width / 2)) < 40 && Math.abs(at.y + at.height / 2 - (button.y + button.height / 2)) < 40,
      `the ring is not on the Download button: ${JSON.stringify([at, button])}`,
    );
    await page.locator("#downloadBtn").click();
    const saved = page.waitForEvent("download");
    await page.locator('#downloadMenu [data-download="xml"]').click();
    await saved;
    await page.locator(".first-play aside").waitFor({ state: "hidden" });
    expect((await h(() => localStorage.getItem("first-play:staffroom"))) === "seen", "not remembered");
  });

  await step("after a reload the guide stays closed and the ? button is there", async () => {
    await load();
    await page.waitForTimeout(500);
    expect(await page.isHidden(".first-play aside"), "the card came back");
    expect(await page.isVisible(".fp-open"), "no ? button");
    expect((await page.getAttribute(".fp-open", "aria-label")) === "怎麼玩", "? label");
  });

  await step("the ? button starts it again, and 略過 closes it for good", async () => {
    await page.locator(".fp-open").click();
    await waitCue(1);
    await page.locator(".fp-skip").click();
    await page.locator(".first-play aside").waitFor({ state: "hidden" });
    await load();
    await page.waitForTimeout(500);
    expect(await page.isHidden(".first-play aside"), "the card came back after skipping");
  });

  await step("?guide starts it even after it was seen", async () => {
    await load(pageUrl + (pageUrl.includes("?") ? "&" : "?") + "guide");
    await waitCue(1);
  });

  await context.close();
}

try {
  await walk(1440, 900);
  await walk(390, 844);
} finally {
  await browser.close().catch(() => {});
}
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
