// The rules against MidiToCv in Chromium, over random tunes. usage: node compare.mjs
import http from "node:http";
import { chromium } from "playwright";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const js = (
  await build({ entryPoints: [fileURLToPath(new URL("page.ts", import.meta.url))], bundle: true, format: "esm", write: false, logLevel: "error" })
).outputFiles[0].text;
const server = http.createServer(
  (q, s) => (s.setHeader("content-type", q.url === "/p.mjs" ? "text/javascript" : "text/html"), s.end(q.url === "/p.mjs" ? js : "<!doctype html>")),
);
await new Promise((d) => server.listen(0, "127.0.0.1", d));
const b = await chromium.launch({ executablePath: process.env.CHROME });
const page = await b.newPage();
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
for (const [what, gap, spread, tunes] of [
  ["at least 5 ms apart", 240, 3000, 240],
  ["dense, 1 sample to 6 ms apart", 1, 290, 240],
]) {
  const r = await page.evaluate(
    async ([gap, spread, tunes]) => {
      const { browser, play, make, tune } = await import("/p.mjs");
      const R = make(),
        frames = 48000,
        worst = { pitch: 0, gate: 0, velocity: 0, trig: 0, bend: 0 },
        bad = [],
        late = [];
      let events = 0;
      for (let seed = 1; seed <= tunes; seed++) {
        const voices = 1 + (seed % 4),
          glide = seed % 3 ? 0 : 0.05 * (1 + (seed % 5)),
          ev = tune(seed, frames, gap, spread);
        events += ev.length;
        const a = await browser(ev, frames, voices, 48000, glide),
          c = play(R, ev, frames, voices, 48000, glide);
        let first;
        for (const k in worst)
          a[k].forEach((x, v) => {
            for (let i = 0; i < frames; i++) {
              const d = Math.abs(x[i] - c[k][v][i]);
              if (d > worst[k]) worst[k] = d;
              if (
                d > 1e-4 &&
                !(k === "pitch" && glide > 0 && Math.min(Math.abs(x[i] - (c[k][v][i + 1] ?? 9)), Math.abs(x[i] - (c[k][v][i - 1] ?? 9))) < 2e-5
                  ? (late.push(d), true)
                  : false) &&
                (!first || i < first.i)
              )
                first = { i, k, v, browser: x[i], rules: c[k][v][i] };
            }
          });
        if (first) {
          // was the voice struck, and met again within the 4 ms of low gate and 5 ms of trigger that follow?
          const m = new Float64Array(1600);
          R.start(m, voices, 48000);
          let last = -1e9,
            met = false,
            e = 0;
          for (let i = 0; i <= first.i; i++) {
            for (let v = 0; v < voices; v++) R.settle(m, v, i);
            for (; e < ev.length && ev[e][0] <= i; e++) {
              const o = first.v * R.F,
                busy = m[o + R.DUE] >= 0 || m[o + R.TRIG] >= 0,
                was = [m[o + R.HELD], m[o + 2], m[R.COUNT]].join();
              R.event(m, ev[e][1], ev[e][2], ev[e][3], i);
              if (busy && was !== [m[o + R.HELD], m[o + 2], m[R.COUNT]].join()) last = i;
            }
          }
          met = first.i - last <= 9 * 48 + 2;
          bad.push({ met, seed, voices, glide, ...first, before: ev.filter((e) => e[0] <= first.i).slice(-4) });
        }
      }
      return {
        late: [late.length, late.reduce((a, b) => Math.max(a, b), 0)],
        worst,
        bad: bad.length,
        unmet: bad.filter((x) => !x.met).length,
        mono: bad.filter((x) => x.voices === 1).length,
        some: [...bad.filter((x) => !x.met), ...bad].slice(0, 4),
        events,
      };
    },
    [gap, spread, tunes],
  );
  console.log(
    `${what}: ${tunes} tunes, ${r.events} events, ${r.bad} differ (${r.mono} with one voice; ${r.unmet} without a voice met again within 9 ms)`,
    JSON.stringify(r.worst),
    `glide one sample apart: ${r.late[0]} samples, by at most ${r.late[1].toExponential(1)}`,
  );
  for (const x of r.some) console.log("   ", JSON.stringify(x));
}
// the smallest cases, as MidiToCv plays them
const cases = {
  "2 voices full, C5 takes one and is let go 1 ms later, D4 comes 1 ms after": [
    2,
    [
      [100, 1, 48, 1],
      [200, 1, 50, 1],
      [1000, 1, 72, 1],
      [1048, 2, 72, 0],
      [1096, 1, 62, 1],
    ],
    62,
  ],
  "1 voice, C4 held, a 2 ms D4 on top": [
    1,
    [
      [100, 1, 60, 1],
      [1000, 1, 62, 1],
      [1096, 2, 62, 0],
    ],
    60,
  ],
};
for (const [what, [voices, ev, want]] of Object.entries(cases)) {
  const r = await page.evaluate(
    async ([voices, ev]) => {
      const { browser, play, make } = await import("/p.mjs");
      const f = (x) => x.pitch.map((p, v) => [Math.round(p[9000] * 12 + 60), x.gate[v][9000]]);
      return { browser: f(await browser(ev, 9600, voices, 48000, 0)), rules: f(play(make(), ev, 9600, voices, 48000, 0)) };
    },
    [voices, ev],
  );
  console.log(`${what}; [note, gate] per voice after 0.2 s, ${want} should sound:`, JSON.stringify(r));
}
await b.close();
server.close();
