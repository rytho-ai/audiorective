import { chromium } from "playwright";
import { preview } from "vite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const catalog = JSON.parse(readFileSync(new URL("../catalog.json", import.meta.url), "utf8"));
const single = process.argv[2];
if (single) assert(catalog.some((entry) => entry.app === single));
const root = fileURLToPath(new URL(single ? "../../" + single + "/" : "../", import.meta.url));
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ["--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
});
const server = await preview({ root, configFile: false, preview: { host: "127.0.0.1", port: 0 } });
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 840 }, deviceScaleFactor: 0.8 });
  page.setDefaultTimeout(30000);
  const issues = [];
  page.on("pageerror", (e) => issues.push(e.message.slice(0, 130)));
  page.on("response", (r) => {
    if (r.status() >= 400) issues.push(r.url().slice(-80));
  });
  page.on("console", (m) => {
    if (m.type() === "error") issues.push(m.text().slice(0, 120));
  });
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    window.peakLevel = 0;
    AudioNode.prototype.connect = function (target, ...args) {
      if (target === this.context.destination) {
        const probe = this.context.createAnalyser(),
          data = new Float32Array(8192);
        probe.fftSize = data.length;
        connect.call(this, probe);
        setInterval(() => {
          probe.getFloatTimeDomainData(data);
          for (const x of data) window.peakLevel = Math.max(window.peakLevel, Math.abs(x));
        }, 40);
      }
      return connect.call(this, target, ...args);
    };
  });
  for (const { id, app } of catalog) {
    if (single && single !== app) continue;
    issues.length = 0;
    try {
      await page.setViewportSize(id === "guitar" ? { width: 780, height: 600 } : { width: 1240, height: 840 });
      const url = server.resolvedUrls.local[0];
      const old = page.frames()[1];
      if (old) await page.locator("#next").click();
      else await page.goto(url + (single === "guitar-studio" ? "guitar-studio/" : "") + "#" + id);
      if (!single) {
        await page.locator('iframe[src*="/' + app + '/"]').waitFor();
        if (old) assert(old.isDetached());
        assert.equal(new URL(page.url()).hash, "#" + id);
      }
      const f = single ? page.mainFrame() : page.frames()[1];
      await f.waitForLoadState("domcontentloaded");
      const sel = { orbit: "#startBtn", feedback: "#power", pinball: "#launch", guitar: 'button:has-text("Play demo")' }[id] || "#play:enabled";
      const button = f.locator(sel).first();
      await button.waitFor();
      if (id === "guitar") await button.evaluate((el) => el.click());
      else await button.click();
      if (id === "feedback") await page.keyboard.press("1");
      if (["spring", "draw", "clay"].includes(id)) await f.locator("#stage").click({ force: true });
      await f.waitForFunction(() => window.peakLevel > 0.0001, null, { timeout: 60000, polling: 100 });
      const peak = await f.evaluate(() => window.peakLevel);
      const click = async (selector) => f.locator(selector).first().click();
      const toggle = async (name, after) => {
        const button = f.getByRole("button", { name, exact: true });
        await button.click();
        if (after) await f.getByRole("button", { name: after, exact: true }).waitFor();
        else assert(await button.evaluate((el) => el.classList.contains("selected") || el.getAttribute("aria-pressed") === "true"));
      };
      switch (id) {
        case "draw":
          await toggle("Ink");
          break;
        case "clay":
          await toggle("Slice", "Join");
          break;
        case "garden":
          await toggle("Night", "Day");
          break;
        case "spring":
          await toggle("Orbit magnet");
          break;
        case "tape":
          await toggle("Frequency");
          break;
        case "glass":
          await toggle("Water glasses", "Back to furnace");
          break;
        case "prism":
          await toggle("Freeze scan", "Resume scan");
          break;
        case "pinball":
          await toggle("Edit board", "Done");
          break;
        case "orbit":
          await toggle("Play trio", "Restore layout");
          break;
        case "feedback":
          await toggle("Cut", "Restore");
          break;
        case "loom": {
          await page.keyboard.down("ArrowRight");
          await page.waitForTimeout(400);
          await page.keyboard.up("ArrowRight");
          const saved = page.waitForEvent("download");
          await click('button:has-text("Save WAV")');
          assert((await saved).suggestedFilename().endsWith(".wav"));
          break;
        }
        case "piano": {
          await f.waitForFunction(() => window.pianoStatus().samples === 21);
          await click("#own");
          const attacks = await f.evaluate(() => window.pianoStatus().attacks);
          await page.keyboard.press("a");
          await f.waitForFunction((n) => window.pianoStatus().attacks > n, attacks);
          break;
        }
        case "trumpet": {
          await f.waitForFunction(() => window.hornStatus().samples === 16);
          await click("#air");
          await f.waitForFunction(() => document.querySelector("#air").classList.contains("on"));
          const before = await f.evaluate(() => window.hornStatus());
          await page.keyboard.down("1");
          await f.waitForFunction(() => window.hornStatus().active === "1");
          const after = await f.evaluate(() => window.hornStatus());
          assert.notEqual(after.noteOn, before.noteOn);
          assert.equal(after.attacks, before.attacks);
          await page.keyboard.up("1");
          break;
        }
      }
      if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/" + id + ".jpg" });
      assert.deepEqual(issues.slice(0, 3), []);
      console.log(app, "audio peak", peak);
    } catch (e) {
      console.error(app, e.message.slice(0, 320), issues.slice(0, 5));
      process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
