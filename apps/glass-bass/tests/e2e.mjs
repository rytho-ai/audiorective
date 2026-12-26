// The page as a person uses it, in real Chrome: play, pause, pieces, the pointer, the keys, a MIDI keyboard, both languages.
// Start the dev server first (pnpm dev), then: node tests/e2e.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.addInitScript(() => {
  // listen to whatever reaches the speakers, and stand in for a MIDI keyboard
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination) {
      const a = (window.__analyser ??= new AnalyserNode(this.context, { fftSize: 16384 }));
      connect.call(this, a);
    }
    return connect.call(this, to, ...rest);
  };
  window.__peak = () => {
    const d = new Float32Array(16384);
    window.__analyser?.getFloatTimeDomainData(d);
    return d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  };
  const input = Object.assign(new EventTarget(), { id: "k", state: "connected" });
  const access = Object.assign(new EventTarget(), { inputs: new Map([["k", input]]) });
  navigator.requestMIDIAccess = async () => access;
  window.__midi = (bytes) => input.dispatchEvent(Object.assign(new Event("midimessage"), { data: new Uint8Array(bytes) }));
});
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
  if (!ok) failed++;
};
const wait = (ms) => page.waitForTimeout(ms);
const status = () => page.evaluate(() => window.glass.status());
const peak = () => page.evaluate(() => window.__peak());
const quiet = () => wait(1500);

await page.goto("http://127.0.0.1:5426/");
await page.waitForFunction(() => window.glass, null, { timeout: 30000 });
check("guide opens on first visit", await page.locator("#instructions").isVisible());
await page.keyboard.press("h");
check("H closes the guide", !(await page.locator("#instructions").isVisible()));
check("silent before playing", (await peak()) === 0);

// She takes about 0.4 s a picture in a software renderer, which starves the page's own scheduling while the meter is read.
// The sound is checked with the picture held; the picture is checked on its own at the end.
await page.evaluate(() => {
  const draw = window.requestAnimationFrame.bind(window);
  let frame;
  window.requestAnimationFrame = (f) => ((frame = f), 0);
  window.__draw = () => {
    window.requestAnimationFrame = draw;
    draw(frame);
  };
});
await wait(1500);

await page.click("#play");
await wait(2500);
let s = await status();
check("piece plays", s.mode === "song" && s.seconds > 1.5, `seconds ${s.seconds.toFixed(2)}`);
const p1 = await peak();
check("piece is audible", p1 > 0.03, p1.toFixed(3));
await page.click("#play");
await quiet();
const paused = await status();
check("pause holds and silences", paused.mode === "paused" && (await peak()) < 0.005, `peak ${(await peak()).toFixed(4)}`);
await page.click("#play");
await wait(800);
const resumed = await status();
check(
  "resume continues",
  resumed.mode === "song" && resumed.seconds > paused.seconds,
  `${paused.seconds.toFixed(2)} -> ${resumed.seconds.toFixed(2)} ${resumed.mode}`,
);
await page.click("#restart");
await quiet();
check("stop silences", (await status()).mode === "hand" && (await peak()) < 0.005);

for (const [name, key] of [
  ["A", "a"],
  ["S", "s"],
  ["D", "d"],
  ["F", "f"],
]) {
  await page.keyboard.down(key);
  await wait(350);
  const v = await peak();
  await page.keyboard.up(key);
  check(`key ${name} sounds`, v > 0.03, v.toFixed(3));
  await wait(150);
}
await page.keyboard.down("5");
await page.keyboard.down("s");
await wait(250);
check("number + string frets", (await status()).held[1] === 38, String((await status()).held));
await page.keyboard.down("7");
await wait(250);
check("second number hammers on", (await status()).held[1] === 40);
await page.keyboard.up("7");
await wait(200);
check("releasing it pulls off", (await status()).held[1] === 38);
await page.keyboard.up("s");
await page.keyboard.up("5");
await quiet();
check("released keys are silent", (await peak()) < 0.005 && (await status()).held.every((h) => h === null), (await peak()).toFixed(4));
await page.keyboard.down("x");
await wait(60);
const ghost = await peak();
await page.keyboard.up("x");
check("muted note sounds short", ghost > 0.003, ghost.toFixed(3));
await quiet();

await page.evaluate(() => window.glass.at(0));
await page.keyboard.press("a");
await quiet();
let [x, y] = await page.evaluate(() => window.glass.screenOf(2, 0));
await page.mouse.move(x, y);
await page.mouse.down();
await wait(300);
check("click plucks the string under the pointer", (await status()).held[2] === 38 && (await peak()) > 0.03, String((await status()).held));
await page.mouse.up();
await quiet();
[x, y] = await page.evaluate(() => window.glass.screenOf(2, 5));
await page.mouse.move(x, y);
await page.mouse.down();
await wait(200);
const from = (await status()).held[2];
const [x2, y2] = await page.evaluate(() => window.glass.screenOf(2, 9));
await page.mouse.move(x2, y2, { steps: 12 });
await wait(200);
const to = (await status()).held[2];
check("press and drag on the neck frets and slides", from === 43 && to === 47, `${from} -> ${to}`);
await page.mouse.up();
await quiet();

await page.click("#midi");
await wait(300);
check("MIDI connects", (await page.textContent("#midi")).includes("MIDI on"), await page.textContent("#midi"));
await page.evaluate(() => window.__midi([0x90, 45, 100]));
await wait(300);
check("MIDI note sounds", (await peak()) > 0.03 && (await status()).held.includes(45), String((await status()).held));
await page.evaluate(() => window.__midi([0x80, 45, 0]));
await quiet();
check("MIDI note off", (await peak()) < 0.005);

await page.click("#song");
await page.getByRole("option", { name: "Slow Lantern" }).click();
check("piece menu", (await status()).piece === "lantern" && (await status()).bpm === 70);
await page.click("#play");
await wait(2200);
check("second piece is audible", (await peak()) > 0.03);
await page.locator("#bpm").fill("100");
await wait(1200);
s = await status();
check("tempo changes while playing", s.bpm === 100 && s.mode === "song" && (await peak()) > 0.01, `bpm ${s.bpm}`);
await page.locator("#volume").fill("0");
await quiet();
check("volume 0 is silent", (await peak()) < 0.002, (await peak()).toFixed(5));
await page.locator("#volume").fill("72");
await page.click("#restart");

await page.click(".instrument-language > button");
await page.getByRole("option", { name: "繁體中文" }).click();
await wait(200);
check("Chinese", (await page.textContent("#play")).includes("播放") && (await page.textContent("#camera")).includes("全景"));
const left = await page.evaluate(() =>
  [...document.querySelectorAll("main button, main label span, #hint")].map((e) => e.textContent.trim()).filter((t) => /^[A-Za-z ]{4,}$/.test(t)),
);
check("no English control left", !left.length, left.join(" | "));

await page.click("#film");
check("clean view hides chrome", !(await page.locator("footer").isVisible()));
await page.click("#exit", { force: true });
check("restore", await page.locator("footer").isVisible());

await page.setViewportSize({ width: 390, height: 844 });
await wait(400);
const phone = await page.evaluate(() => ({
  overflow: document.documentElement.scrollWidth - innerWidth,
  small: [...document.querySelectorAll("main button, main input")]
    .filter((e) => e.offsetParent && !e.closest(".instrument-language"))
    .map((e) => ({ id: e.id, h: e.getBoundingClientRect().height }))
    .filter((e) => e.h < 43.5),
}));
check("390 px: no sideways scroll", phone.overflow <= 0, String(phone.overflow));
check("390 px: 44 px targets", !phone.small.length, JSON.stringify(phone.small));
await page.setViewportSize({ width: 1280, height: 800 });
await page.evaluate(() => window.__draw());
await page.click("#play");
await wait(4000);
const moving = await status();
check("the player plays on screen", moving.mode === "song" && moving.seconds > 1, `seconds ${moving.seconds.toFixed(2)}`);
const short = await page.evaluate(() => [3, 9, 17].map((t) => window.glass.at(t).short));
check(
  "her fingers are on their points in the browser",
  short.every((s) => (s.fret === null || s.fret < 0.003) && s.reach < 0.005),
  JSON.stringify(short),
);
check("no page errors", !errors.length, errors.join(" | "));
await browser.close();
process.exit(failed ? 1 : 0);
