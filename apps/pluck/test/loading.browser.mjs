import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { preview } from "vite";

test("loading one song allows queued play, cancellation and retry", async (t) => {
  const downloads = [];
  let aborted = false;
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "hold-first-excerpt",
        configurePreviewServer({ middlewares }) {
          middlewares.use((req, res, next) => {
            if (!req.url.endsWith(".flac")) return next();
            downloads.push(req.url);
            if (downloads.length !== 1) return next();
            // Hold the response halfway through the actual first track until the client cancels.
            const bytes = readFileSync(new URL("../../dj-booth/public/album/01.flac", import.meta.url));
            res.writeHead(200, { "content-type": "audio/flac", "content-length": bytes.length });
            res.on("close", () => {
              aborted = true;
            });
            res.write(bytes.subarray(0, Math.ceil(bytes.length / 2)));
          });
        },
      },
    ],
  });
  t.after(() => server.close());
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(15000);
    await page.goto(server.resolvedUrls.local[0], { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#instructions #loading progress[value]");
    await page.waitForFunction(() => document.querySelector("#loading output").textContent === "50%");
    assert.equal(downloads.length, 1);
    assert.equal(await page.locator(".songs button").count(), 11);
    await page.click(".first-sound");
    assert.equal(await page.getAttribute("#play", "aria-label"), "Cancel queued playback");
    await page.click(".file");
    await page.click(".songs button:nth-child(2)");
    await page.waitForFunction(() => document.querySelector("#play").ariaLabel === "Pause");
    assert.equal(await page.innerText("#track"), "99.1%");
    assert.ok(aborted);
    await page.route("**/*.flac", (r) => r.fulfill({ status: 503 }), { times: 1 });
    await page.click("#track");
    await page.click(".songs button:nth-child(3)");
    await page.waitForSelector("#loading button:visible");
    assert.equal(await page.innerText("#track"), "99.1%");
    assert.equal(await page.getAttribute("#play", "aria-label"), "Pause");
    await page.click("#loading button");
    await page.waitForSelector("#loading[hidden]", { state: "attached" });
    assert.equal(await page.innerText("#track"), "Who’s That");
    await page.waitForFunction(() => document.querySelector("#play").ariaLabel === "Pause");
  } finally {
    await browser.close();
  }
});

test("switching looks preserves playback and material, then restores the saved look", async (t) => {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const requests = [];
    page.on("request", (request) => {
      if (request.url().endsWith(".flac")) requests.push(request.url());
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.click(".first-sound");
    await page.waitForSelector("#seek:enabled");
    await page.tap("nav button:nth-child(2)");
    const before = Number(await page.inputValue("#seek"));
    assert.equal(await page.locator("section #look").count(), 0);
    assert.match(await page.innerText("header #look"), /PLUCK/);
    for (const label of ["pixel art", "glass", "pixel art"]) {
      assert.equal(await page.getAttribute("#look", "aria-label"), "PLUCK · Switch to " + label);
      await page.tap("#look");
      const icon = label === "pixel art" ? "i" : ".sample";
      await page.waitForSelector('nav button:nth-child(2)[aria-pressed="true"] ' + icon);
      assert.equal(await page.getAttribute("#play", "aria-label"), "Pause");
    }
    assert.ok(Number(await page.inputValue("#seek")) > before);
    assert.equal(requests.length, 1);
    await page.reload();
    await page.waitForSelector("nav i:visible");
    assert.equal(await page.getAttribute("#look", "aria-label"), "PLUCK · Switch to glass");
  } finally {
    await browser.close();
  }
});
