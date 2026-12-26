// Exercise the built app. Run after pnpm build with node smoke/controller.mjs.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({ preview: { port: 0, host: "127.0.0.1" } });
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes("unknown command:")) errors.push(m.text());
  });
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port + "/?controller");
  const key = (name) => page.getByTitle(name, { exact: true });
  const route = (id) => page.locator('[data-route="' + id + '"][role=tab]');
  await page.waitForFunction(() => window.app.decks.every((c) => c.track.value && !c.loading.value && c.deck.cells.stretchReady.value));
  await page.waitForFunction(() => window.app.decks.every((c) => c.bands !== null));
  // the album ships whole: eleven songs of 60 s, each with a steady grid before anything is analysed
  const album = await page.evaluate(async () => {
    const songs = window.app.library.value.filter((e) => e.crates.includes("album"));
    const cached = (e) => window.app.beats.cache.get(e.id, window.app.beats.variant);
    const seconds = async (e) => (await window.app.ctx.decodeAudioData(await (await fetch(e.url)).arrayBuffer())).duration;
    return Promise.all(songs.map(async (e) => ({ title: e.title, seconds: await seconds(e), bpm: cached(e)?.raw.bpm })));
  });
  assert.equal(album.length, 11);
  for (const song of album) assert.ok(song.seconds === 60 && song.bpm > 0, JSON.stringify(song));
  const checkView = async (name) => {
    await page.waitForFunction((name) => {
      const image = document.querySelector(".arc img");
      return image?.currentSrc.includes(name) && image.naturalWidth === 2560;
    }, name);
  };
  await checkView("angle");
  await page.getByRole("button", { name: "Top view" }).click();
  await checkView("top");
  await page.getByRole("button", { name: "Angle view" }).click();
  await checkView("angle");
  await key("Zoom 1").click();
  await key("Zoom -1").click();
  await key("A play").click();
  await key("B sync").click();
  await key("B play").click();
  await page.waitForFunction(() =>
    window.app.decks.every((c) => c.deck.cells.playing.value && c.deck.positionAt() > 0 && Math.abs(c.effectiveBpm - 85) < 0.01),
  );
  const bar = await key("Crossfader").boundingBox();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.9, bar.y + bar.height / 2, { steps: 20 });
  await page.mouse.up();
  assert.ok(await page.evaluate(() => window.app.engine.xf.pos > 0.8));
  await key("B loop").click();
  assert.equal(await page.evaluate(() => window.app.B.loopBeats.value), 4);
  await key("B loop").click();
  const wheel = await key("A scratch").boundingBox();
  await page.mouse.move(wheel.x + wheel.width * 0.8, wheel.y + wheel.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(wheel.x + wheel.width * 0.6, wheel.y + wheel.height * 0.25, { steps: 6 });
  await page.waitForFunction(() => window.app.A.deck.cells.scrubbing.value);
  const before = await page.evaluate(() => window.app.B.deck.positionAt());
  await route("perform").evaluate((b) => b.click());
  await page.locator(".arc").waitFor({ state: "detached" });
  await page.mouse.up();
  await page.waitForFunction((t) => !window.app.A.deck.cells.scrubbing.value && window.app.B.deck.positionAt() > t, before);
  await page.setViewportSize({ width: 390, height: 844 });
  await route("arc").tap();
  await page.getByRole("button", { name: "Deck B", exact: true }).tap();
  await key("B pad 1").tap();
  assert.ok(await page.evaluate(() => window.app.B.hotcues.value[0] != null));
  await key("B PITCH").tap();
  await key("B pad 4").tap();
  assert.equal(await page.evaluate(() => window.app.B.keyShift.value), 3);
  await page.getByRole("button", { name: "Mixer", exact: true }).tap();
  await key("reverb").tap();
  assert.equal(await page.evaluate(() => window.app.engine.fx.state.kind), "reverb");
  await key("Reset mix").tap();
  assert.ok(await page.evaluate(() => window.app.decks.every((c) => !c.deck.cells.playing.value)));
  assert.deepEqual(errors, []);
  console.log("PASS controller");
} finally {
  await browser?.close();
  server.httpServer.close();
}
