// Flavours in a browser: arrows, menu, shake by button and by paw, and the way back. usage: node smoke/shake.mjs <url> <folder for pictures>
import { chromium } from "playwright";
// the page's own handle, with every knob as 0 to 1
const shim = () => {
  const { plugin, rabbit } = window.mochi;
  const at = (q) => (q.choices ? q.choices.indexOf(q.value) / (q.choices.length - 1) : q.position);
  window.mochi = {
    rabbit,
    get values() {
      return Object.values(plugin.params).map(at);
    },
  };
};
const [, , url, out] = process.argv;
const br = await chromium.launch({ executablePath: process.env.CHROME, args: ["--headless=new", "--autoplay-policy=no-user-gesture-required"] });
const p = await br.newPage({ viewport: { width: 860, height: 600 } });
p.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
await p.goto(url);
await p.evaluate(shim);
const state = async (what) => {
  await p.waitForTimeout(120);
  const s = await p.evaluate(() => ({
    name: document.querySelector("#name").textContent,
    v: mochi.values.map((x) => +x.toFixed(3)).join(" "),
    back: !document.querySelector("#back").disabled,
    level: +mochi.rabbit.level.toFixed(3),
  }));
  console.log(what.padEnd(16), s.name.padEnd(18), s.v, s.back ? "back" : "");
  return s;
};
const ok = (c, m) => console.log(c ? "  ok" : "  FAILED", m);
await p.keyboard.down("a");
await p.keyboard.down("g");
const first = await state("start");
await p.click("#next");
await state("next");
await p.click("#prev");
ok((await state("prev")).v === first.v, "back at the first flavour");
await p.click("#prev");
ok((await state("prev again")).name === "Arcade Snack", "wraps round");
await p.click("#name");
await p.waitForTimeout(200);
await p.screenshot({ path: out + "/f1.png" });
await p.click("#menu button:nth-child(8)");
const chosen = await state("menu");
await p.click("#shake");
const shaken = await state("shake");
ok(shaken.v !== chosen.v && shaken.v.split(" ").at(-1) === first.v.split(" ").at(-1), "changed, volume left alone");
await p.waitForTimeout(250);
await p.screenshot({ path: out + "/f2.png" });
await p.mouse.move(462, 427);
await p.waitForTimeout(150);
await p.mouse.down();
for (const x of [520, 410, 520, 410, 500]) {
  await p.mouse.move(x, 410, { steps: 5 });
  await p.waitForTimeout(70);
}
await p.screenshot({ path: out + "/f3.png" });
await p.mouse.up();
const paw = await state("by the paw");
ok(paw.v !== shaken.v, "the paw shakes too");
await p.click("#back");
ok((await state("back")).v === shaken.v, "one step back");
await p.click("#back");
ok((await state("back")).v === chosen.v, "two steps back");
const k = await p.locator("#grains .knob").first().boundingBox();
await p.mouse.move(k.x + 30, k.y + 25);
await p.mouse.wheel(0, -100);
ok((await state("turned a knob")).name === "Slow Sunrise *", "marked as changed");
await p.waitForTimeout(500);
ok((await state("sounding")).level > 0.005, "still sounding");
await p.screenshot({ path: out + "/f4.png" });
await br.close();
