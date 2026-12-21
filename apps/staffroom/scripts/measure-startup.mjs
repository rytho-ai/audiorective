// Time to reveal (the boot screen gone) and time to playback-ready, in headless Chrome with a cold cache and a throttled network.
//
//   node scripts/measure-startup.mjs [--dist <dir>] [--runs 3] [--server gzip|preview] [--url <dev server url>]
//
// `gzip` (default) serves the built folder from a tiny static server that compresses text, as a real host does; `preview` runs `vite preview`,
// which does not compress. `--url` measures an already running server (the dev server) once, without throttling.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const dist = resolve(arg("dist", join(here, "../dist")));
const runs = Number(arg("runs", "3"));
const mode = arg("server", "gzip");
const devUrl = arg("url", "");
const PROFILES = devUrl
  ? [{ name: "unthrottled (dev server)", down: 0, up: 0, latency: 0 }]
  : [
      { name: "10 Mbps / 40 ms", down: 10_000_000, up: 10_000_000, latency: 40 },
      { name: "1.6 Mbps / 150 ms (slow 4G)", down: 1_600_000, up: 750_000, latency: 150 },
    ];
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

function gzipServer() {
  const server = createServer((req, res) => {
    let path = join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, "index.html");
    if (!existsSync(path)) return res.writeHead(404).end();
    const type = TYPES[extname(path)] ?? "application/octet-stream";
    const headers = { "content-type": type };
    const stream = createReadStream(path);
    if (extname(path) in TYPES && extname(path) !== ".wasm") {
      res.writeHead(200, { ...headers, "content-encoding": "gzip" });
      stream.pipe(createGzip({ level: 6 })).pipe(res);
    } else {
      res.writeHead(200, headers);
      stream.pipe(res);
    }
  });
  return new Promise((ok) =>
    server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${server.address().port}/`, stop: () => server.close() })),
  );
}

async function previewServer() {
  const port = 5461 + Math.floor(Math.random() * 30);
  const child = spawn("pnpm", ["exec", "vite", "preview", "--outDir", dist, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: join(here, ".."),
    stdio: "ignore",
  });
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return { url, stop: () => child.kill() };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const server = devUrl ? { url: devUrl, stop() {} } : mode === "preview" ? await previewServer() : await gzipServer();
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});
console.log(`${devUrl ? "dev server" : `dist ${dist} via ${mode}`}`);
try {
  for (const profile of PROFILES) {
    const rows = [];
    for (let run = 0; run < (devUrl ? 1 : runs); run++) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); // a fresh context: cold cache
      await context.addInitScript(() => {
        localStorage.setItem("first-play:staffroom", "seen");
        const at = { reveal: 0, playback: 0, sounds: 0 };
        window.__timing = at;
        let seen = false;
        new MutationObserver(() => {
          const booting = document.documentElement.classList.contains("booting");
          if (booting) seen = true;
          else if (seen && !at.reveal) at.reveal = performance.now();
        }).observe(document, { attributes: true, subtree: true, attributeFilter: ["class"] });
        const t = setInterval(() => {
          if (!at.playback && window.__score?.playback) at.playback = performance.now();
          if (!at.sounds && window.__score?.playback && document.getElementById("loadSt")?.hidden) {
            at.sounds = performance.now();
            clearInterval(t);
          }
        }, 5);
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      if (profile.down)
        await cdp.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: profile.latency,
          downloadThroughput: profile.down / 8,
          uploadThroughput: profile.up / 8,
        });
      let bytes = 0;
      cdp.on("Network.loadingFinished", (e) => (bytes += e.encodedDataLength));
      await page.goto(server.url, { waitUntil: "commit" });
      await page.waitForFunction(() => window.__timing.sounds > 0, null, { timeout: 120000 });
      const t = await page.evaluate(() => window.__timing);
      rows.push({ ...t, bytes });
      await context.close();
    }
    const f = (k) => rows.map((r) => Math.round(r[k]));
    console.log(`${profile.name}`);
    console.log(`  reveal ms   ${f("reveal").join(" / ")}  median ${median(f("reveal"))}`);
    console.log(`  playback ms ${f("playback").join(" / ")}  median ${median(f("playback"))}`);
    console.log(`  sounds ms   ${f("sounds").join(" / ")}  median ${median(f("sounds"))}`);
    console.log(`  transferred MB ${rows.map((r) => (r.bytes / 1e6).toFixed(2)).join(" / ")}`);
  }
} finally {
  await browser.close();
  server.stop();
}
