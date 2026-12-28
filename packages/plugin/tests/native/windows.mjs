// Drive the actual WebView2 inside each Windows plugin. Only the test process enables CDP.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

function wav(raw) {
  const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const data = Buffer.alloc(44 + 2 * samples.length);
  data.write("RIFF");
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(48000, 24);
  data.writeUInt32LE(192000, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.min(1, Math.max(-1, v)) * 32767), 44 + 2 * i));
  return data;
}

async function test(name, port) {
  console.log("Playing", name);
  const cwd = await mkdtemp(join(tmpdir(), "editor-"));
  const root = process.argv[2];
  const format = name.endsWith(".vst3") ? "VST3" : "CLAP";
  const binary = root ? resolve(root, format, "Rytho", name) : resolve("out", name);
  const child = spawn(resolve("windows.exe"), [binary], {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
      WEBVIEW2_USER_DATA_FOLDER: join(cwd, "profile"),
    },
  });
  const finished = once(child, "exit");
  let browser;
  try {
    const deadline = Date.now() + 45000;
    while (!existsSync(join(cwd, "ready"))) {
      assert.equal(child.exitCode, null, "Host exited before playback");
      assert(Date.now() < deadline, "Editor did not open");
      await delay(100);
    }
    browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { timeout: 10000 });
    const page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url() === "https://audiorective.invalid/editor");
    assert(page, "Missing WebView2 editor");
    page.setDefaultTimeout(10000);
    const mochi = name.startsWith("Mochi");
    const key = page.locator(mochi ? '.key[data-n="60"]' : ".seg path").first();
    const lit = page.locator(mochi ? '.key[data-n="60"].on' : '.seg path[fill="#ff8a1e"]');
    await key.waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await delay(300);
    const before = await page.screenshot({ path: "evidence/" + name + "-idle.png" });
    const box = await key.boundingBox();
    assert(box);
    assert.equal(await lit.count(), 0);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * (mochi ? 0.8 : 0.5));
    await page.mouse.down();
    await writeFile(join(cwd, "pressed"), "");
    await lit.first().waitFor({ state: "attached" });
    await delay(350);
    const after = await page.screenshot({ path: "evidence/" + name + "-playing.png" });
    assert(after.length > 10000 && !before.equals(after), "Missing rendered key change");
    await page.mouse.up();
    await writeFile(join(cwd, "released"), "");
    await lit.first().waitFor({ state: "detached" });
    await writeFile(join(cwd, "unlit"), "");
    await browser.close();
    browser = undefined;
    const [code] = await finished;
    assert.equal(code, 0, name + " playback failed");
    await writeFile("evidence/" + name + ".wav", wav(await readFile(join(cwd, "audio.f32"))));
  } finally {
    await browser?.close();
    if (child.exitCode === null) child.kill();
  }
}
await mkdir("evidence", { recursive: true });
let port = 9320;
for (const format of ["vst3", "clap"]) for (const instrument of ["Mochi", "Draw Synth"]) await test(instrument + "." + format, port++);
