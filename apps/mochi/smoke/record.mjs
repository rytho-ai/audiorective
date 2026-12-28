// The record button in a browser: play, record, stop, and the rabbit eats it; then a silent take. usage: node smoke/record.mjs <url> <folder for pictures>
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
const state = () =>
  p.evaluate(() => ({
    sound: Math.round(mochi.values[0] * 4),
    name: document.querySelector(".snack:nth-child(5) span").textContent,
    says: mochi.rabbit.words.text,
    rec: document.querySelector("#rec span").textContent,
    level: +mochi.rabbit.level.toFixed(3),
  }));
await p.keyboard.down("a");
await p.keyboard.down("g");
await p.waitForTimeout(600);
await p.click("#rec");
await p.waitForTimeout(2500);
await p.screenshot({ path: out + "/r1.png" });
console.log("recording", JSON.stringify(await state()));
await p.click("#rec");
await p.waitForTimeout(1200);
await p.screenshot({ path: out + "/r2.png" });
console.log("eaten", JSON.stringify(await state()));
await p.click("#rec");
await p.waitForTimeout(1200);
await p.click("#rec");
await p.waitForTimeout(1000);
console.log("eaten again", JSON.stringify(await state()));
await p.keyboard.up("a");
await p.keyboard.up("g");
await p.waitForTimeout(6000);
await p.click("#rec");
await p.waitForTimeout(700);
await p.click("#rec");
await p.waitForTimeout(700);
console.log("silent take", JSON.stringify(await state()));
await br.close();
