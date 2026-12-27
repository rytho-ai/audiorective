// Shared helpers for the studio smoke scripts: a throwaway Vite server, headless Chromium with a fake
// microphone, a virtual Web MIDI input, and small readers for ZIP / WAV bytes.
import assert from "node:assert/strict";
import { createServer as createNetServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

/** Smoke-only: hands the page the library's offline render functions and a few classes it builds throwaway fixtures from (not part of the shipped app). */
const exposeRuntime = {
  name: "smoke-expose-runtime",
  transformIndexHtml: {
    order: "pre",
    handler: () => [
      {
        tag: "script",
        attrs: { type: "module" },
        children: [
          'import * as runtime from "@audiorective/daw/runtime";',
          'import { AudioRecorder } from "@audiorective/recorder";',
          'import { SampleLibrary } from "@audiorective/samples";',
          'import { TimeStretch } from "@audiorective/effects/time-stretch";',
          "window.__smoke = { runtime, AudioRecorder, SampleLibrary, TimeStretch };",
        ].join(" "),
        injectTo: "head",
      },
    ],
  },
};
import { chromium } from "playwright";
import { ortWasm } from "../vite-ort.mjs";

export { assert };
export const studioRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const freePort = () =>
  new Promise((ok, fail) => {
    const s = createNetServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

/**
 * Runs `body({ url, browser, newStudio, errors, server })`, always closing browser and server; exits non-zero on failure.
 * `budget` is how long the whole run may take before the watchdog fails it (150 s unless a smoke with a long step says otherwise).
 */
export async function run(name, body, { budget = 150_000 } = {}) {
  const port = await freePort();
  const server = await createServer({
    configFile: false,
    root: studioRoot,
    logLevel: "error",
    plugins: [exposeRuntime, ortWasm()],
    server: { host: "127.0.0.1", port, strictPort: true, watch: null, hmr: false },
  });
  let browser;
  const errors = [];
  const t0 = Date.now();
  let code = 0;
  let watchdog;
  try {
    await server.listen();
    // a hung step must fail the run, not hang it
    watchdog = setTimeout(() => {
      console.error(`FAIL ${name}: no result after ${budget / 1000} s`);
      process.exit(1);
    }, budget);
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
    const url = `http://127.0.0.1:${port}/`;
    /** A fresh browser context (own storage, so no autosave carries over) with a booted studio page. */
    const newStudio = async (opts = {}) => {
      const lang = opts.lang === undefined ? "zh-Hant" : opts.lang; // null exercises the real first launch
      const context =
        opts.context ??
        (await browser.newContext({ acceptDownloads: true, permissions: ["microphone"], viewport: opts.viewport ?? { width: 1440, height: 900 } }));
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const text = m.text();
        if (/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|fonts\.g/.test(text)) return; // offline web fonts
        errors.push(`console.error: ${text}`);
      });
      await page.addInitScript(() => {
        window.showSaveFilePicker = undefined; // saves go through the download fallback
      });
      // pin the language before the app boots, but only when nothing is saved yet so a reload keeps the user's choice
      await page.addInitScript((language) => {
        try {
          if (language && !localStorage.getItem("studio-settings-v1"))
            localStorage.setItem("studio-settings-v1", JSON.stringify({ language, languageVersion: 1 }));
        } catch {
          /* storage blocked */
        }
      }, lang);
      if (opts.init) await page.addInitScript(opts.init); // e.g. a spy that must exist before the app boots
      if (opts.fakeMidi) await page.addInitScript({ path: resolve(studioRoot, "smoke/fake-midi.js") }); // plug / unplug / send via window.__fakeMidi
      // ?project=demo goes through the start screen's own flag (demo | new | basic | last | <id>); opts.project overrides, null stops on the start screen
      const flag = opts.project === undefined ? "demo" : opts.project;
      await page.goto(flag ? `${url}?project=${flag}` : url);
      await (flag ? waitBooted(page) : waitStart(page));
      return page;
    };
    await body({ url, browser, newStudio, errors, server });
    assert.deepEqual(errors, [], "console / page errors");
    console.log(`PASS ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (error) {
    code = 1;
    console.error(`FAIL ${name}:`, error?.stack ?? error);
    if (errors.length) console.error("errors seen:", errors);
  } finally {
    clearTimeout(watchdog);
    await browser?.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
  process.exit(code);
}

// ---- Page helpers -----------------------------------------------------------------------------

export const toastText = (page) => page.locator(".toast-host .toast").allInnerTexts();
export const waitToast = (page, re, timeout = 15_000) =>
  page.waitForFunction((src) => [...document.querySelectorAll(".toast-host .toast")].some((t) => new RegExp(src).test(t.textContent)), re.source, {
    timeout,
  });

/** File menu -> item by command id. */
export async function fileMenu(page, cmd) {
  await page.locator('[data-role="file-menu"]').click();
  await page.locator(`.menu-item[data-cmd="${cmd}"]`).click();
}

/** File > New project (default name 未命名, empty template; accepting the unsaved-changes dialog when it shows) leaving an empty song. */
export async function newEmptySong(page) {
  await fileMenu(page, "file.new");
  await page.locator('[data-role="prompt-ok"]').click();
  const ok = page.locator('[data-role="confirm-ok"]');
  if (await ok.isVisible({ timeout: 1000 }).catch(() => false)) await ok.click();
  await page.waitForFunction(
    () =>
      window.app.project.tracks.length === 0 &&
      window.app.project.title === "未命名" &&
      !document.body.dataset.start &&
      !document.querySelector(".boot-overlay"),
  );
}

/** Opens the form that adds a plug-in by its address to the selected track: the device panel's button, then the foot of the browser's plug-ins. */
export async function openPluginPicker(page) {
  await page.locator('[data-role="plugin-browse"]').click();
  await page.locator('[data-role="plugin-open-picker"]').click();
}

/** Waits for a reloaded studio page to finish booting (same condition as newStudio). */
export const waitBooted = (page) =>
  page.waitForFunction(
    () =>
      window.app?.ws &&
      window.__smoke &&
      document.querySelector(".transport") &&
      !document.querySelector(".boot-overlay") &&
      document.body.dataset.booted &&
      !document.body.dataset.start,
    null,
    { timeout: 60_000 },
  );

/** Waits for the start screen (no project open yet). */
export const waitStart = (page) =>
  page.waitForFunction(
    () =>
      window.app?.ws &&
      window.__smoke &&
      document.body.dataset.booted &&
      document.body.dataset.start === "open" &&
      !document.querySelector(".boot-overlay"),
    null,
    { timeout: 60_000 },
  );

/** Reloads the page and continues the last project through the start screen's ?project=last flag. */
export async function reloadStudio(page, project = "last") {
  const url = new URL(page.url());
  await page.goto(`${url.origin}/?project=${project}`);
  await waitBooted(page);
}

/** Highest master level (dBFS) seen over `ms`, polled every 40 ms. */
export async function peakFor(page, ms = 700) {
  let peak = -Infinity;
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(() => window.app.ws.cells.levels.value.master);
    if (Number.isFinite(v)) peak = Math.max(peak, v);
    await page.waitForTimeout(40);
  }
  return peak;
}

/** A virtual Web MIDI input on `navigator.requestMIDIAccess` (headless Chromium has no MIDI hardware). */
export async function installVirtualMidi(page) {
  await page.evaluate(() => {
    const input = new EventTarget();
    input.name = "Smoke MIDI";
    window.__smokeMidi = input;
    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: async () => ({
        inputs: {
          forEach: (visit) => visit(input),
          get size() {
            return 1;
          },
        },
        outputs: { forEach() {} },
        addEventListener() {},
        removeEventListener() {},
      }),
    });
  });
}
export const midiSend = (page, data) =>
  page.evaluate((bytes) => {
    const event = new Event("midimessage");
    Object.defineProperty(event, "data", { value: new Uint8Array(bytes) });
    window.__smokeMidi.dispatchEvent(event);
  }, data);

export const press = (page, selector) => page.locator(selector).click();

/** Master peak after letting the transport play for `ms`. */
export async function playAndMeasure(page, ms = 2500) {
  await page.evaluate(() => window.app.ws.seek(0));
  await page.locator('[data-role="play"]').click();
  let peak = -Infinity;
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(() => window.app.ws.cells.levels.value.master);
    if (Number.isFinite(v)) peak = Math.max(peak, v);
    await page.waitForTimeout(100);
  }
  await page.locator('[data-role="stop"]').click();
  return peak;
}

// ---- Bytes ------------------------------------------------------------------------------------

export function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = new Map();
  for (let at = 0; at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50; ) {
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength + extraLength;
    assert.ok(start + size <= bytes.length, `ZIP entry ${name} is truncated`);
    entries.set(name, bytes.subarray(start, start + size));
    at = start + size;
  }
  return entries;
}

/** Peak (0..1) of a PCM WAV (16 / 24 / 32-bit int or 32-bit float). */
export function wavPeak(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), "RIFF", "not a WAV");
  let at = 12;
  let fmt = null;
  while (at + 8 <= bytes.length) {
    const id = new TextDecoder().decode(bytes.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    if (id === "fmt ") fmt = { tag: view.getUint16(at + 8, true), bits: view.getUint16(at + 22, true) };
    if (id === "data") {
      assert.ok(fmt, "WAV without fmt chunk");
      const bytesPer = fmt.bits / 8;
      const end = Math.min(bytes.length, at + 8 + size);
      let peak = 0;
      for (let p = at + 8; p + bytesPer <= end; p += bytesPer) {
        let v;
        if (fmt.tag === 3) v = view.getFloat32(p, true);
        else if (fmt.bits === 16) v = view.getInt16(p, true) / 32768;
        else if (fmt.bits === 24) v = (((view.getUint8(p + 2) << 24) | (view.getUint8(p + 1) << 16) | (view.getUint8(p) << 8)) >> 8) / 8388608;
        else v = view.getInt32(p, true) / 2147483648;
        peak = Math.max(peak, Math.abs(v));
      }
      return peak;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
}

/** Bounding box of an element once it has stopped moving (docks and panels slide open for ~240 ms). */
export async function settledBox(page, locator) {
  let last = null;
  for (let i = 0; i < 40; i++) {
    const box = await locator.boundingBox();
    if (box && last && Math.abs(box.x - last.x) < 0.5 && Math.abs(box.y - last.y) < 0.5 && Math.abs(box.height - last.height) < 0.5) return box;
    last = box;
    await page.waitForTimeout(80);
  }
  throw new Error("element never settled");
}

/** Offline render of a beat range (optionally only some tracks) through the library; returns peak and RMS of the mix. */
export function renderRange(page, range, trackIds) {
  return page.evaluate(
    async ({ range, trackIds }) => {
      const { renderMixRange } = window.__smoke.runtime;
      const r = await renderMixRange(window.app.ws, {
        expectedVersion: window.app.project.cells.version.value,
        range,
        trackIds,
        prerollSeconds: 4,
      });
      if (r.status !== "rendered") throw new Error(`render ${r.status}`);
      let peak = 0;
      let sum = 0;
      let n = 0;
      for (const ch of r.audio.channels)
        for (let i = 0; i < ch.length; i++) {
          const v = Math.abs(ch[i]);
          if (v > peak) peak = v;
          sum += v * v;
          n++;
        }
      return { peak, rms: Math.sqrt(sum / Math.max(1, n)), seconds: r.durationSeconds };
    },
    { range, trackIds },
  );
}

/** The message catalogues (`zh`, `en`, and `translate(lang, id, params)`), loaded through the smoke's own Vite server. */
export async function loadCatalogue(server) {
  return server.ssrLoadModule("/src/i18n/index.ts");
}

/** The studio's one SampleLibrary (the module instance the app itself uses; the page imports it through the dev server). */
export const sampleLibrary = (page, body) =>
  page.evaluate(
    async ({ src }) => {
      const { sampleLibrary } = await import("/src/views/audition/library.ts");
      return new Function("lib", "app", `return (${src})(lib, app)`)(sampleLibrary(window.app), window.app);
    },
    { src: body.toString() },
  );

/** A mono 16-bit PCM WAV of one second at 48 kHz holding a constant level (a flat "pulse"). */
export function flatWav(amplitude, seconds = 1) {
  const rate = 48_000;
  const frames = Math.round(rate * seconds);
  const data = Buffer.alloc(44 + frames * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 44; i < data.length; i += 2) data.writeInt16LE(Math.round(amplitude * 32767), i);
  return data;
}
