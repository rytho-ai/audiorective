import { chromium } from "playwright";
import { preview } from "vite";
import { basename } from "node:path";
import assert from "node:assert/strict";
const root = process.cwd();
const app = basename(root);
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ["--enable-unsafe-swiftshader"],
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
  // drawn without a graphics card: the glass apps get the low quality their HD button gives
  await page.addInitScript(() => localStorage.setItem("audiorective.glass.picture", "low"));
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
  if (app === "guitar-studio") await page.setViewportSize({ width: 780, height: 600 });
  await page.goto(server.resolvedUrls.local[0] + (app === "guitar-studio" ? "guitar-studio/" : ""));
  const f = page.mainFrame();
  const guide = f.locator("dialog");
  const help = f.getByRole("button", { name: "How to play", exact: true });
  await guide.waitFor();
  const language = guide.locator(".instrument-language button");
  const speak = async (name) => {
    await language.click();
    await guide.locator(".instrument-menu").getByRole("option", { name, exact: true }).click();
  };
  await speak("繁體中文");
  await guide.getByRole("button", { name: "先自己試試" }).waitFor();
  assert.equal(await f.locator("html").getAttribute("lang"), "zh-Hant");
  await speak("English");
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/" + app + "-guide.jpg" });
  await guide.getByRole("button", { name: "Explore first" }).waitFor();
  assert.equal(await guide.locator(".gesture").count(), 1);
  assert.equal(await f.evaluate(() => window.peakLevel), 0);
  await guide.locator(".first-sound:enabled").click();
  await guide.waitFor({ state: "hidden" });
  await help.click();
  await guide.getByRole("button", { name: "Close guide" }).waitFor();
  assert.equal(await guide.locator(".first-sound").count(), 0);
  await guide.waitFor();
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  await page.keyboard.press(["glass-piano", "guitar-studio", "glass-singer"].includes(app) ? "?" : "h");
  await guide.waitFor();
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  await f.waitForFunction(() => window.peakLevel > 0.0001, null, { timeout: 60000, polling: 100 });
  const peak = await f.evaluate(() => window.peakLevel);
  if (["brass-rain", "draw-to-music", "sound-clay"].includes(app)) await f.locator("#stage").click({ force: true });
  const click = async (selector) => f.locator(selector).first().click();
  const toggle = async (name, after) => {
    const button = f.getByRole("button", { name, exact: true });
    await button.click();
    if (after) await f.getByRole("button", { name: after, exact: true }).waitFor();
    else assert(await button.evaluate((el) => el.classList.contains("selected") || el.getAttribute("aria-pressed") === "true"));
  };
  const choose = async (label, option) => {
    await f.getByRole("combobox", { name: label, exact: true }).click();
    await f.locator(".instrument-menu").getByRole("option", { name: option, exact: true }).click();
    assert.equal(await f.locator(".instrument-menu").isVisible(), false);
  };
  const pick = async (button, option) => {
    await click(button);
    await f.locator(".instrument-menu").getByRole("option", { name: option }).click();
  };
  switch (app) {
    case "guitar-studio":
      await click("#controls");
      await choose("Guitar voice", "Edge");
      await choose("Tone", "Crunch");
      assert.equal(await f.locator("#voicing").evaluate((el) => el.selectedIndex), 2);
      assert.equal(await f.locator("#tone").evaluate((el) => el.selectedIndex), 1);
      break;
    case "draw-to-music":
      await toggle("Ink");
      break;
    case "sound-clay":
      await toggle("Slice", "Join");
      break;
    case "singing-garden":
      await choose("Creature", "Kick Crab");
      await click("#settings summary");
      await toggle("Night", "Day");
      break;
    case "brass-rain":
      await toggle("Orbit magnet");
      await choose("Sculpture controls", "Weights");
      await f.getByRole("button", { name: "Glass", exact: true }).click();
      await choose("Sculpture controls", "Play");
      break;
    case "tape-decay":
      await toggle("Frequency");
      break;
    case "glassblower":
      await toggle("Water glasses", "Back to furnace");
      break;
    case "sonic-kaleidoscope":
      await toggle("Freeze scan", "Resume scan");
      break;
    case "music-pinball":
      if (await f.locator("#build").isDisabled()) await click("#launch");
      await toggle("Edit board", "Done");
      break;
    case "light-table":
      await toggle("Play trio", "Restore layout");
      break;
    case "no-input-mixer":
      await toggle("Cut", "Restore");
      break;
    case "sound-loom": {
      await page.keyboard.down("ArrowRight");
      await page.waitForTimeout(400);
      await page.keyboard.up("ArrowRight");
      await click("#settings summary");
      const saved = page.waitForEvent("download");
      await click('button:has-text("Save WAV")');
      assert((await saved).suggestedFilename().endsWith(".wav"));
      await toggle("Replay take", "Stop replay");
      await click('button:has-text("New take")');
      await f.locator("button:disabled").filter({ hasText: "Replay take" }).waitFor();
      await page.keyboard.press("Space");
      await f.locator("button:enabled").filter({ hasText: "Replay take" }).waitFor();
      await toggle("Pattern loom", "Scratch loom");
      await toggle("Scratch loom", "Pattern loom");
      break;
    }
    case "glass-piano": {
      await f.waitForFunction(() => window.pianoStatus().ready);
      await choose("Piano tone", "Felt");
      assert.equal(await f.evaluate(() => window.pianoStatus().tone), "felt");
      await click("[popovertarget]");
      await click("#inside");
      await page.keyboard.press("Escape");
      await click("#own");
      const attacks = await f.evaluate(() => window.pianoStatus().attacks);
      await page.keyboard.press("a");
      await f.waitForFunction((n) => window.pianoStatus().attacks > n, attacks);
      break;
    }
    case "glass-trumpet": {
      await f.waitForFunction(() => window.hornStatus().model === "D");
      await choose("Camera", "Valves");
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
    case "glass-singer": {
      await pick("#camera", "Her");
      await click("#restart");
      await page.keyboard.press("z");
      await page.keyboard.down("d");
      await f.waitForFunction(() => document.querySelector("#readout").textContent === "Him · E3 · ah");
      await page.keyboard.up("d");
      assert.equal(await f.evaluate(() => window.glass.status().mode), "hand");
      break;
    }
    case "glass-drum":
    case "glass-bass": {
      await pick("#song", app === "glass-drum" ? /Bossa/i : /Lantern/i);
      await click("#restart");
      await page.keyboard.press("f");
      const { mode, phase } = await f.evaluate(() => window.glass.status());
      assert.equal(mode ?? phase, app === "glass-drum" ? "stopped" : "hand");
      assert.match(await f.locator("#readout").textContent(), app === "glass-drum" ? /^Snare/ : /^G · open/);
      break;
    }
  }
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/" + app + ".jpg" });
  if (await f.locator("#leave").count()) {
    await click("#film");
    await click("#leave");
    assert.equal(await f.locator("#leave").isVisible(), false);
    if (!(await f.locator("#reset").isVisible())) await click("#settings summary");
    await click("#reset");
    await f.getByRole("button", { name: "Confirm reset" }).click();
    await f.getByRole("button", { name: "Reset session" }).waitFor();
  }
  await page.reload();
  await help.waitFor();
  assert.equal(await guide.isVisible(), false);
  assert.deepEqual(issues.slice(0, 3), []);
  console.log(app, "audio peak", peak);
} finally {
  await browser.close();
  server.httpServer.close();
}
