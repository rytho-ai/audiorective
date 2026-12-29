// Re-take the showroom card screenshots (public/showroom/thumbs/*.jpg) from the built site, so a card shows the page as it is now.
//
//   pnpm -r build && node scripts/bundle-showroom-apps.mjs      # from the repository root: the site plus /showroom/apps/<name>/
//   node apps/web/scripts/capture-showroom-thumbs.mjs           # every card
//   node apps/web/scripts/capture-showroom-thumbs.mjs fx-chain daw-studio   # only these
//
// Each target is opened in headless Chromium, put into a telling state (playing, analysed, a pad hit) and captured at 16:10:
// a demo page from its `.demo-panel`, an app from its first screen. Run it by hand after changing a page; it is not part of the build.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright";

import catalog from "../src/data/apps.json" with { type: "json" };

const here = new URL(".", import.meta.url).pathname;
const site = join(here, "../dist");
const out = join(here, "../public/showroom/thumbs");

const press = (page) => page.locator(".demo-panel button.is-primary").first().click();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** name → [url, what to do before the shot]. Demos are shot from their panel, apps (`app-` files) from the viewport. */
const DEMOS = {
  faces: async (page) => {
    await page.locator(".faces .go").click();
    await page.keyboard.press("f");
    await page.keyboard.press("5");
    await page.waitForFunction(
      () => document.querySelectorAll(".faces canvas").length === 3 && [...document.querySelectorAll(".faces canvas")].every((c) => c.width > 300),
    );
    await wait(500);
  },
  "piano-roll": async () => {},
  waveform: async (page) => {
    await page.waitForFunction(() => /slices/i.test(document.querySelector(".demo-readout")?.textContent ?? ""), null, { timeout: 30000 });
    await wait(500);
    await page.keyboard.press("3");
    await wait(120);
  },
  sequencer: async (page) => (await press(page), wait(2000)),
  launcher: async (page) => (await press(page), wait(2500)),
  "fx-chain": async (page) => (await press(page), wait(2000)),
  analysis: async (page) => {
    await page.waitForFunction(() => !document.querySelector("#play")?.disabled, null, { timeout: 30000 });
    await page.click("#play");
    await page.waitForFunction(() => /done/i.test(document.querySelector(".demo-readout")?.textContent ?? ""), null, { timeout: 180000 });
    await page.click("#play"); // the piece ended while analysing: play it again so the chord follows
    await wait(300);
    if (/play/i.test((await page.textContent("#play")) ?? "")) await page.click("#play");
    await wait(4000);
  },
  pixi: async (page) => {
    const box = await page.locator(".demo-panel canvas").first().boundingBox();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.35);
    await page.mouse.down();
    await wait(1500);
  },
  livehouse: async () => wait(3000),
};
async function startMochiEffect(page) {
  await page.locator("#run").click();
  await wait(1200);
}

const APPS = {
  pluck: async (page) => {
    await page.locator(".first-sound").click();
    await page.locator("#seek:enabled").waitFor();
    const box = await page.locator("section canvas").first().boundingBox();
    await page.mouse.move(box.x + box.width * 0.38, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.38, box.y + box.height * 0.22);
    await wait(600);
  },
  "daw-studio": async () => wait(5000), // opened on its demo song
  staffroom: async (page) => {
    // The guided first play starts on a first visit and would cover the score: mark it seen, then open the piece.
    await page.evaluate(() => localStorage.setItem("first-play:staffroom", "seen"));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.getElementById("loadSt")?.hidden, null, { timeout: 60000 });
    // A real piece instead of the starter template: the composed piano piece, opened the way a person would (the file input).
    await page.setInputFiles("#xmlFile", join(here, "../../staffroom/tests/fixtures/late-garden.musicxml"));
    await page.waitForSelector("#importModal:not([hidden])");
    await page.click("#importOk");
    await page.evaluate(() => scrollTo(0, 0));
    await wait(1500);
  },
  "dj-booth": async () => wait(6000), // both starter tracks load
  "slab-sampler": async () => wait(4000),
  "skiff-rack": async () => wait(2000),

  "draw-synth": async () => wait(2000),
  "mochi-color": startMochiEffect,
  "mochi-play": startMochiEffect,
  mochi: async (page) => {
    // Past the guide, with a chord held: the shot shows the grains.
    await page.evaluate(() => localStorage.setItem("first-play:mochi", "seen"));
    await page.reload({ waitUntil: "load" });
    for (const key of ["a", "d", "g"]) await page.keyboard.down(key);
    await wait(2500);
  },
  // These two open on a card over an empty stage: start them, so the shot shows the app at work.
  "auto-pitch": async (page) => {
    // The guided first play would scroll the page and cover the lower half.
    await page.evaluate(() => localStorage.setItem("first-play:pitch", "seen"));
    await page.reload({ waitUntil: "load" });
    await page.locator('.go[data-src="test"]').click();
    await wait(6000);
  },
  "rhythm-game": async (page) => {
    await page.getByRole("button", { name: "Start", exact: true }).click();
    // Drum on the center keys through the first bars, so the shot shows hits and a running combo.
    await page.evaluate(
      (ms) =>
        new Promise((done) => {
          const press = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code.at(-1).toLowerCase(), bubbles: true }));
          let i = 0;
          const drum = setInterval(() => {
            const code = i++ % 2 ? "KeyJ" : "KeyF";
            press("keydown", code);
            press("keyup", code);
          }, 25);
          setTimeout(() => (clearInterval(drum), done()), ms);
        }),
      9000,
    );
  },
  "earshot-gallery": async (page) => {
    await page.getByRole("button", { name: "Explore Gallery" }).click();
    await wait(2500);
  },
};

/** A static server for dist/, answering /x/ with /x/index.html. */
function serve() {
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".wasm": "application/wasm",
  };
  const server = createServer((req, res) => {
    let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
    let file = join(site, path);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

if (!existsSync(join(site, "showroom/apps"))) throw new Error("Build the site and bundle the apps first (see the top of this file).");
const only = process.argv.slice(2);
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US" });

for (const [name, act] of Object.entries(DEMOS)) {
  if (only.length && !only.includes(name)) continue;
  const page = await context.newPage();
  await page.goto(`${base}/showroom/${name}/`, { waitUntil: "load" });
  await act(page);
  const panel = name === "livehouse" || name === "faces" ? null : await page.locator(".demo-panel").first().boundingBox();
  // Below the panel's header row, as wide as fits the panel's height at 16:10.
  let clip = { x: 0, y: 0, width: 1280, height: 800 };
  if (panel) {
    const top = panel.y + 50;
    const height = Math.min(panel.width * 0.625, panel.height - 50);
    clip = { x: panel.x, y: top, width: height * 1.6, height };
  }
  await page.screenshot({ path: join(out, `demo-${name}.jpg`), clip, type: "jpeg", quality: 82, fullPage: true });
  await page.close();
  console.log(`demo-${name}.jpg`);
}
for (const { slug: name, query = "" } of catalog) {
  if (only.length && !only.includes(name)) continue;
  const page = await context.newPage();
  await page.goto(`${base}/showroom/apps/${name}/${query}`, { waitUntil: "load" });
  if (APPS[name]) await APPS[name](page);
  else {
    await page.locator(".first-sound").click({ timeout: 10000 });
    await wait(2200);
  }
  await page.screenshot({ path: join(out, `app-${name}.jpg`), clip: { x: 0, y: 0, width: 1280, height: 800 }, type: "jpeg", quality: 82 });
  await page.close();
  console.log(`app-${name}.jpg`);
}
await browser.close();
server.close();
