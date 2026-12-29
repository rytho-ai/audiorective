// Walks through the page in both languages and lists what is in the wrong one: text, titles, labels and what the rabbit says. usage: node smoke/language.mjs <url>
// The browser asks for Chinese; the page has to begin in English all the same.
import { chromium } from "playwright";
const [, , url] = process.argv;
let wrong = 0;
const br = await chromium.launch({ executablePath: process.env.CHROME });
const run = async (size, touch) => {
  const c = await br.newContext({ viewport: size, locale: "zh-TW", hasTouch: touch, isMobile: touch });
  const p = await c.newPage();
  p.setDefaultTimeout(3000);
  p.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
  await p.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    window.drawn = new Set();
    CanvasRenderingContext2D.prototype.fillText = function (t, ...a) {
      window.drawn.add(t);
      return draw.call(this, t, ...a);
    };
    navigator.requestMIDIAccess = async () => Object.assign(new EventTarget(), { inputs: new Map() });
  });
  await p.goto(url);
  await p.waitForTimeout(200);
  const seen = { en: new Set(), zh: new Set() };
  const look = async (l) => {
    for (const t of await p.evaluate(() => {
      const out = [...window.drawn];
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (n.nodeType === 3) {
          if (!n.parentElement.closest("script,style")) out.push(n.data.trim());
        } else for (const a of ["aria-label", "title", "aria-valuetext", "placeholder", "alt"]) if (n.hasAttribute(a)) out.push(n.getAttribute(a));
      }
      window.drawn.clear();
      return out;
    }))
      if (t) seen[l].add(t);
  };
  const tour = async (l) => {
    await look(l);
    const say = (t) => p.evaluate((x) => mochi.rabbit.say(x), t);
    if (await p.locator('#knobs[aria-expanded="false"]').isVisible()) await p.click("#knobs");
    if (await p.locator(".fp-open").isVisible()) {
      await p.click(".fp-open");
      await p.locator('.instrument-menu [role="option"]').first().click();
    }
    await look(l);
    await p.keyboard.press("a");
    await p.waitForTimeout(150);
    await look(l);
    const b = await p.evaluate(() => {
      const r = mochi.rabbit.bodyOnPage();
      return [r.x + r.width * 0.8, r.y + r.height / 2];
    });
    await p.mouse.move(...b);
    await p.mouse.down();
    await p.mouse.move(b[0], b[1] + 20);
    await p.waitForTimeout(100);
    await look(l);
    await p.mouse.up();
    await p.waitForTimeout(100);
    await look(l);
    await p.click("#shake");
    await p.waitForTimeout(150);
    await look(l);
    await p.click("#back");
    await p.click("#next");
    await p.waitForTimeout(80);
    await look(l);
    await p.click("#name");
    await look(l);
    await p.keyboard.press("Escape");
    if (await p.locator("#midi").count()) {
      await p.click("#midi");
      await p.waitForTimeout(80);
      await look(l);
      await p.click("#midi");
    }
    for (const t of [
      "Munch, munch…",
      "Yum! With Tune at 0, C4 is its own pitch",
      "Big bite: it ate the first 21 seconds",
      "Can't chew that. Try a WAV or an MP3",
      "Nothing to taste in there",
      "Too small to chew. Try a longer sound",
      "It ate its own song",
      "The browser keeps MIDI to itself",
      "Your keyboard is in. Play!",
    ]) {
      await say(t);
      await p.waitForTimeout(40);
    }
    await look(l);
    // on a phone the button is with the knobs
    if (await p.locator('#knobs[aria-expanded="false"]').isVisible()) await p.click("#knobs");
    await look(l);
    await p.click("#rec");
    await p.waitForTimeout(400);
    await look(l);
    await p.keyboard.down("a");
    await p.waitForTimeout(300);
    await p.click("#rec");
    await p.keyboard.up("a");
    await p.waitForTimeout(400);
    await look(l);
    const ears = await p.evaluate(() => {
      const r = mochi.rabbit.bodyOnPage();
      return [r.x + r.width * 0.22, r.y - r.height * 0.08, r.x + r.width * 0.34, r.bottom - r.height * 0.09];
    });
    await p.mouse.move(ears[0], ears[1]);
    await p.waitForTimeout(4200);
    await look(l);
    await p.mouse.move(ears[2], ears[3]);
    await p.waitForTimeout(80);
    await look(l);
  };
  const first = await p.evaluate(() => document.documentElement.lang);
  await tour("en");
  await p.click(".instrument-language button");
  await look("en");
  await p.click("[role=option]:has-text('繁體中文')");
  await p.waitForTimeout(100);
  await tour("zh");
  await look("zh");
  const han = /\p{Script=Han}/u;
  // units, the name on the wall, and the language menu's own words stay as they are
  const same = /^(mochi|English|Language|[\d.]+ ms)$/;
  const inEnglish = [...seen.en].filter((t) => han.test(t) && t !== "繁體中文");
  const inChinese = [...seen.zh].filter((t) => /[A-Za-z]{2,}/.test(t) && !han.test(t) && !same.test(t));
  console.log(
    size.width,
    "begins in",
    first,
    "|",
    seen.en.size,
    "and",
    seen.zh.size,
    "strings | Chinese in the English:",
    inEnglish,
    "| English in the Chinese:",
    inChinese,
  );
  if (first !== "en" || inEnglish.length || inChinese.length || seen.en.size < 60 || seen.zh.size < 60) wrong++;
  await p.reload();
  await p.waitForTimeout(200);
  console.log("  after a reload:", await p.evaluate(() => document.documentElement.lang));
  await c.close();
};
await Promise.all([run({ width: 1100, height: 740 }, false), run({ width: 390, height: 664 }, true)]);
await br.close();
process.exitCode = wrong ? 1 : 0;
