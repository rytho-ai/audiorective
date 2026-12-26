// (g) Themes: Settings > 一般 > 主題 switches the whole interface live (午夜 / 青石 / 畫布 / 蘭紫 / 金, plus 跟隨系統), the choice persists
// across a reload and shows on the start screen, role tokens change per theme, and canvas-drawn art (the arrangement waveform thumbnail)
// is recoloured without a reload.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { assert, run } from "./lib.mjs";

const SHOTS = process.env.SHOTS_DIR; // optional: where to save themes-*.png screenshots
const shot = async (page, name) => {
  if (!SHOTS) return;
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: resolve(SHOTS, `themes-${name}.png`) });
  } catch {
    /* screenshots are a convenience */
  }
};

// what each theme must put on the root (hex as the browser reports custom properties: lower-case)
const EXPECT = {
  midnight: { "--bg": "#09090b", "--accent": "#ff6a3d", "--sounding": "#3ddc97", "--agent": "#a78bfa", "--playhead": "#ffffff" },
  slate: { "--bg": "#25323a", "--accent": "#a6c35c", "--sounding": "#f2c14e", "--agent": "#c4a7ff", "--playhead": "#ffffff" },
  canvas: { "--bg": "#f1eee8", "--accent": "#2b2925", "--sounding": "#13865b", "--agent": "#6d42e8", "--playhead": "#2b2925" },
  orchid: { "--bg": "#17121f", "--accent": "#c084fc", "--sounding": "#3ddc97", "--agent": "#5cc8ff", "--playhead": "#ffffff" },
  gold: { "--bg": "#050403", "--accent": "#ffb64e", "--sounding": "#ffdc8c", "--agent": "#8ecbff", "--playhead": "#ffedb8" },
};

const openSettings = async (page) => {
  if ((await page.locator(".side").getAttribute("data-open")) !== "true" || (await page.locator(".side").getAttribute("data-kind")) !== "settings")
    await page.locator('[data-side="settings"]').click();
  await page.locator('[data-role="settings"]').waitFor();
  await page.waitForFunction(() => document.querySelector(".side").getBoundingClientRect().width > 430);
};
const tokens = (page, names) =>
  page.evaluate(
    (names) => Object.fromEntries(names.map((n) => [n, getComputedStyle(document.documentElement).getPropertyValue(n).trim().toLowerCase()])),
    names,
  );
const bodyBg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

/** The colour (rgb) of the most opaque pixel of the Warm pad clip's waveform canvas, once the canvas holds a drawing. */
const waveformPixel = (page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 40; i++) {
      const clip = [...document.querySelectorAll(".arr-clip")].find((c) => c.textContent.trim().startsWith("Warm pad"));
      const cv = clip?.querySelector(".thumb canvas");
      if (cv && !cv.hidden && cv.width > 0) {
        const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data;
        let best = -1;
        let rgb = null;
        for (let p = 0; p < d.length; p += 4) if (d[p + 3] > best) ((best = d[p + 3]), (rgb = [d[p], d[p + 1], d[p + 2]]));
        if (best > 0) return { rgb, alpha: best };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  });

await run("themes", async ({ newStudio, errors }) => {
  const page = await newStudio();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "midnight", "default theme is 午夜");
  assert.equal(await page.evaluate(() => window.app.settings.theme.value), "midnight");
  // The quick picker must repaint in place. A new canvas has a default backing width
  // for one frame, even when a screenshot taken after the switch looks correct.
  assert.equal(await page.locator("[data-skin]").count(), 5);
  await page.locator('[data-role="play"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="play"]').dataset.playing === "true");
  const report = await page.evaluate(async () => {
    const scroll = document.querySelector(".arr-scroll");
    const clip = document.querySelector('.arr-clip.audio[data-track-id="pad"]');
    const canvas = clip.querySelector("canvas");
    const frame = () => new Promise(requestAnimationFrame);
    const geometry = () =>
      [
        scroll.scrollLeft,
        scroll.clientWidth,
        window.app.ui.pxPerBeat.value,
        ...[clip, canvas, ...document.querySelectorAll("[data-skin]")].flatMap((el) => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        }),
        canvas.width,
        canvas.height,
      ].join(",");
    const before = geometry();
    const images = new Set();
    const painted = {};
    const startTime = document.querySelector('[data-counter="time"]').textContent;
    for (const id of ["canvas", "slate", "orchid", "gold", "midnight"]) {
      const button = document.querySelector(`[data-skin="${id}"]`);
      button.click();
      for (let i = 0; i < 18; i++) {
        await frame();
        if (!canvas.isConnected || geometry() !== before) throw Error(`${id} moved or replaced the waveform: ${before} -> ${geometry()}`);
      }
      if (document.documentElement.dataset.theme !== id || button.getAttribute("aria-pressed") !== "true") throw Error(id);
      // Compare coverage, independent of palette changes.
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      let alpha = 0;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] > 0) count++;
        alpha += pixels[i];
      }
      if (!count) throw Error(`${id} blank waveform`);
      images.add(count);
      painted[id] = { count, alpha };
    }
    // Gold traces the same outline as canvas and fills it more strongly.
    const goldFill = painted.gold.count === painted.canvas.count && painted.gold.alpha > painted.canvas.alpha;
    return { shapes: images.size, goldFill, advanced: startTime !== document.querySelector('[data-counter="time"]').textContent };
  });
  assert.deepEqual(report, { shapes: 4, goldFill: true, advanced: true });

  // Skins change the face of each control without moving launch or fader targets during playback.
  // Gold keeps midnight's corners in Session and has its own mixer strip.
  for (const [view, selector, distinct] of [
    ["session", ".track-head, .scene-play, .slot[data-clip], .slot-play", 4],
    ["mixer", ".mx-strip, .mx-fader input, .mx-ms, .mx-meter", 5],
  ]) {
    await page.locator(`[data-view="${view}"]`).click();
    await page.locator(selector).first().waitFor();
    const shapes = await page.evaluate(async (selector) => {
      const controls = [...document.querySelectorAll(selector)];
      // Let the horizontal view transition finish before measuring the first skin.
      for (let el = controls[0]; el; el = el.parentElement) await Promise.all(el.getAnimations().map((a) => a.finished));
      const geometry = () =>
        controls
          .map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [x, y, width, height].join(",");
          })
          .join(";");
      const before = geometry();
      const radii = new Set();
      for (const id of ["canvas", "slate", "orchid", "gold", "midnight"]) {
        document.querySelector(`[data-skin="${id}"]`).click();
        for (let i = 0; i < 16; i++) {
          await new Promise(requestAnimationFrame);
          if (geometry() !== before) throw Error(`${id} shifted controls in ${selector}`);
        }
        radii.add(getComputedStyle(controls[0]).borderRadius);
      }
      return radii.size;
    }, selector);
    assert.equal(shapes, distinct, view);
    // what a state looks like must not depend on the skin having thought of it
    const states = await page.evaluate(
      async ([view, ids]) => {
        const out = {};
        for (const id of ids) {
          document.querySelector(`[data-skin="${id}"]`).click();
          // while the skins cross-fade, a colour stays near the old one whatever the state is
          do await new Promise((done) => setTimeout(done, 100));
          while (document.documentElement.classList.contains("theme-fading") || document.getAnimations().some((a) => a instanceof CSSTransition));
          if (view === "session") {
            const slot = document.querySelector(".slot[data-clip]");
            const look = () => {
              const { borderTopColor, boxShadow, outline, backgroundColor, backgroundImage } = getComputedStyle(slot);
              return [borderTopColor, boxShadow, outline, backgroundColor, backgroundImage].join();
            };
            const idle = look();
            slot.dataset.state = "queued"; // the view puts it back on its next frame
            out[id] = look() !== idle;
          } else {
            const strip = document.querySelector(".mx-strip[data-track]") ?? document.querySelector(".mx-strip");
            const was = strip.classList.contains("selected");
            strip.classList.add("selected");
            out[id] = / 0px 0px 0px 1px/.test(getComputedStyle(strip).boxShadow);
            strip.classList.toggle("selected", was);
          }
        }
        return out;
      },
      [view, ["canvas", "slate", "orchid", "gold", "midnight"]],
    );
    assert.ok(Object.values(states).every(Boolean), `${view}: a queued slot or a selected strip is not marked in ${JSON.stringify(states)}`);
  }
  await page.locator('[data-view="arrange"]').click();
  await page.locator('[data-role="stop"]').click();
  await openSettings(page);
  assert.equal(await page.locator(".th-card").count(), 6, "five themes plus 跟隨系統");
  assert.equal(await page.locator('.th-card[data-value="midnight"]').getAttribute("aria-checked"), "true");

  const pixels = {};
  for (const id of ["midnight", "slate", "canvas", "orchid", "gold"]) {
    await page.locator(`.th-card[data-value="${id}"]`).click();
    await page.waitForFunction((id) => document.documentElement.dataset.theme === id, id);
    assert.equal(await page.evaluate(() => window.app.settings.theme.value), id);
    assert.equal(await page.locator(`.th-card[data-value="${id}"]`).getAttribute("aria-checked"), "true", `${id} card is pressed`);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("studio-settings-v1")).theme), id, "saved in this browser");
    const got = await tokens(page, Object.keys(EXPECT[id]));
    assert.deepEqual(got, EXPECT[id], `${id} tokens`);
    // the cross-fade ends
    await page.waitForFunction(
      () => !document.documentElement.classList.contains("theme-fading") && !document.getAnimations().some((a) => a instanceof CSSTransition),
    );
    const bg = await bodyBg(page);
    const hex = EXPECT[id]["--bg"];
    assert.equal(
      bg,
      `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`,
      `${id} page background`,
    );
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), id === "canvas" ? "light" : "dark");
    // role colours come from tokens: the pressed pill uses the action colour, the play button turns "sounding" while playing
    const pressed = await page.evaluate(() => getComputedStyle(document.querySelector('.seg [aria-pressed="true"]')).backgroundColor);
    const want = EXPECT[id]["--accent"];
    assert.equal(
      pressed,
      `rgb(${parseInt(want.slice(1, 3), 16)}, ${parseInt(want.slice(3, 5), 16)}, ${parseInt(want.slice(5, 7), 16)})`,
      `${id} pressed pill uses the action colour`,
    );
    // the swatch of every card paints with that card's own theme, whatever is active
    const sw = await page.evaluate(() =>
      [...document.querySelectorAll(".th-card[data-value]:not([data-value=system]) .th-sw")].map((s) => getComputedStyle(s).backgroundColor),
    );
    assert.equal(new Set(sw).size, 5, "five distinct swatches");
    // canvas art recolours live: the waveform thumbnail was redrawn with this theme's tokens (no reload happened)
    pixels[id] = await waveformPixel(page);
    assert.ok(pixels[id], `${id}: the waveform canvas holds a drawing`);
    await shot(page, id);
  }
  console.log(
    "waveform thumbnail pixel:",
    Object.entries(pixels)
      .map(([k, v]) => `${k} rgb(${v.rgb}) a=${v.alpha}`)
      .join(" | "),
  );
  assert.notDeepEqual(
    pixels.midnight.rgb,
    pixels.canvas.rgb,
    `waveform pixel changed between 午夜 ${pixels.midnight.rgb} and 畫布 ${pixels.canvas.rgb}`,
  );
  assert.notDeepEqual(pixels.canvas.rgb, pixels.orchid.rgb, "waveform pixel changed between 畫布 and 蘭紫");

  // sounding: the play button turns to the theme's "sounding" colour while audio runs (gold in 青石, green elsewhere)
  await page.locator('.th-card[data-value="slate"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "slate");
  await page.locator('[data-role="play"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="play"]').dataset.playing === "true");
  await page.waitForTimeout(350);
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.querySelector('[data-role="play"]')).backgroundColor),
    "rgb(242, 193, 78)",
    "sounding = warm gold in 青石",
  );
  await page.locator('[data-role="stop"]').click();

  // persists across a reload, and the start screen wears it too
  await page.locator('.th-card[data-value="canvas"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "canvas");
  await page.goto(page.url().split("?")[0]);
  await page.waitForFunction(() => document.body.dataset.booted === "1");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "canvas", "theme survives a reload");
  assert.equal(await bodyBg(page), "rgb(241, 238, 232)");
  await page.locator(".start").waitFor();
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.querySelector(".start")).color),
    "rgb(43, 41, 37)",
    "start screen text uses the theme",
  );
  await shot(page, "start-canvas");

  // 跟隨系統: light -> 畫布, dark -> 午夜, following the OS live
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => (window.app.settings.theme.value = "system"));
  await page.waitForFunction(() => document.documentElement.dataset.theme === "midnight");
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "canvas");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.dataset.theme === "midnight");
  await page.evaluate(() => (window.app.settings.theme.value = "midnight"));

  // a stale value from an older build falls back to the default
  await page.evaluate(() => localStorage.setItem("studio-settings-v1", JSON.stringify({ language: "zh-Hant", theme: "dark" })));
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.booted === "1");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "midnight");
  assert.deepEqual(errors, []);
});
