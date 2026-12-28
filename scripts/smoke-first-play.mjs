// Run from the workspace root after building these apps. Drive the highlighted controls themselves.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const actions = {
  "auto-pitch": ["tap", "tap", "tap", "tap"],
  "draw-synth": ["tap", "curve", "tap"],
  mochi: ["tap", "curve", "tap"],
  "skiff-rack": ["tap", "tempo", "tap"],
  "slab-sampler": ["tap", "tap", "tap"],
  "daw-studio": ["tap", "tap", "tap", "tap"],
  "dj-booth": [],
};
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
async function play(page, app) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tap = (selector) => page.locator(selector).tap();
  if (app === "dj-booth") {
    await page.locator(".coach-text").waitFor();
    await page.waitForFunction(() => window.app.decks.every((c) => c.baseGrid.value && c.deck.cells.stretchReady.value));
    assert.deepEqual(await page.evaluate(() => window.app.decks.map((c) => [Math.round(c.effectiveBpm), c.deck.cells.playing.value])), [
      [120, false],
      [126, false],
    ]);
    assert.match(await page.locator(".coach-text").innerText(), /start A/i);
    await tap("[data-role=coach-collapse]");
    await tap("[data-role=coach-expand]");
    await tap("[data-role=coach-dismiss]");
    await page.locator(".coach").waitFor({ state: "hidden" });
    if (page.viewportSize().width > 700) {
      await tap('[data-cmd="deck.A.play"]');
      await tap('[data-cmd="deck.B.sync"]');
      await tap('[data-cmd="deck.B.play"]');
      await page.waitForFunction(() => window.app.decks.every((c) => c.strip.channel.cells.level.value > -60 && Math.round(c.effectiveBpm) === 120));
      await page.evaluate(() => window.app.A.setFader(0.4));
      await page.waitForFunction(() => window.app.A.effectiveBpm > 121 && Math.abs(window.app.A.effectiveBpm - window.app.B.effectiveBpm) < 0.01);
    }
  } else {
    if (app === "daw-studio") {
      await tap("[data-role=start-guided]");
      await page.locator("[data-role=start-guided]").waitFor({ state: "hidden" });
    }
    const ring = page.locator(".fp-ring");
    for (const [index, action] of actions[app].entries()) {
      console.log(app, index + 1);
      await page.waitForFunction((n) => document.querySelector(".first-play strong")?.innerText.startsWith(n + " /"), index + 1);
      await ring.waitFor();
      // Wait for layout and the initial camera position to settle without intercepting input.
      await page.locator(".fp-skip").tap({ trial: true });
      const { x, y, width, height } = await ring.boundingBox();
      const cx = x + width / 2,
        cy = y + height / 2;
      const viewport = page.viewportSize();
      assert(cx > 0 && cy > 0 && cx < viewport.width && cy < viewport.height, app + " target outside viewport");
      if (action === "tap") await page.touchscreen.tap(cx, cy);
      else {
        await page.mouse.move(cx + (action === "curve" ? width / 4 : 0), cy);
        await page.mouse.down();
        await page.mouse.move(cx + (action === "curve" ? width * 0.38 : 0), cy - 40, { steps: 10 });
        await page.mouse.up();
      }
    }
    await page.locator(".first-play aside").waitFor({ state: "hidden" });
    if (app !== "daw-studio") {
      await tap(".fp-open");
      await tap(".fp-skip");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".fp-open").waitFor();
    }
  }
  assert.deepEqual(errors, []);
}
try {
  for (const app of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(actions)) {
    const server = await preview({ root: "apps/" + app, configFile: false, preview: { host: "127.0.0.1", port: 0 } });
    try {
      for (const width of [1280, 390]) {
        const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: true });
        await page.goto(server.resolvedUrls.local[0], { waitUntil: "domcontentloaded" });
        await play(page, app);
        await page.close();
        console.log("PASS", app, width);
      }
    } finally {
      server.httpServer.close();
    }
  }
} finally {
  await browser.close();
}
