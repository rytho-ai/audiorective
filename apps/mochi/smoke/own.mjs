// Feeds files to the page in a browser. usage: node smoke/own.mjs <url> <folder with riff.wav riff.mp3 "很長的 song.wav" silent.wav notes.wav> <folder for pictures>
import { chromium } from "playwright";
import fs from "fs";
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
const [, , url, dir, out] = process.argv;
const br = await chromium.launch({ executablePath: process.env.CHROME, args: ["--headless=new", "--autoplay-policy=no-user-gesture-required"] });
const p = await br.newPage({ viewport: { width: 860, height: 600 } });
p.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
await p.goto(url);
await p.evaluate(shim);
await p.screenshot({ path: out + "/o0.png" });
await p.keyboard.down("a");
await p.keyboard.down("g");
const state = () =>
  p.evaluate(() => ({
    sound: Math.round(mochi.values[0] * 4),
    name: document.querySelector(".snack:nth-child(5) span").textContent,
    says: mochi.rabbit.words.text,
    level: +mochi.rabbit.level.toFixed(3),
    peaks: mochi.rabbit.own?.length ?? 0,
  }));
for (const f of ["riff.wav", "riff.mp3", "很長的 song.wav", "silent.wav", "notes.wav"]) {
  await p.setInputFiles("#file", `${dir}/${f}`);
  await p.waitForTimeout(1300);
  console.log(f, JSON.stringify(await state()));
}
await p.screenshot({ path: out + "/o1.png" });
await p.click(".snack:nth-child(2)");
await p.waitForTimeout(700);
// a drop: first held over the window, then let go
const b64 = fs.readFileSync(dir + "/riff.wav").toString("base64");
const dt = await p.evaluateHandle((b) => {
  const d = new DataTransfer();
  d.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], "dropped riff.wav", { type: "audio/wav" }));
  return d;
}, b64);
await p.dispatchEvent("#c", "dragover", { dataTransfer: dt, clientX: 300, clientY: 90 });
await p.waitForTimeout(400);
await p.screenshot({ path: out + "/o2.png" });
await p.dispatchEvent("#c", "drop", { dataTransfer: dt, clientX: 300, clientY: 90 });
await p.waitForTimeout(1200);
console.log("dropped", JSON.stringify(await state()));
await p.waitForTimeout(400);
await p.screenshot({ path: out + "/o3.png" });
await br.close();
