// The rules' C against their JavaScript, over the same random tunes. usage: node c.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
const here = import.meta.dirname,
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-"));
const src = `export { Keys } from "./kernel.ts"; export { dspSpecOf } from "@audiorective/core/internal"; export { kernelToC } from "../../packages/plugin/src/build/kernelToC.ts"; export { play, make, tune } from "./rules.mjs";`;
await build({
  stdin: { contents: src, resolveDir: here, loader: "ts" },
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: dir + "/k.mjs",
  logLevel: "error",
  external: ["typescript"],
  banner: {
    js: `import { createRequire as __c } from "node:module"; const require = __c(${JSON.stringify(path.join(here, "../../packages/plugin/x.js"))});`,
  },
});
fs.symlinkSync(path.join(here, "../../packages/plugin/node_modules"), dir + "/node_modules");
const { Keys, dspSpecOf, kernelToC, play, make, tune } = await import(dir + "/k.mjs");
const made = kernelToC(dspSpecOf(Keys), undefined, { states: 1, live: false, reportBase: 0 });
fs.writeFileSync(dir + "/k.h", made.c);
fs.writeFileSync(
  dir + "/m.c",
  `#include "rt.h"
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
void host_report(int a,int b,int c,double d){}
#include "k.h"
static keys_t k; int main(int c, char **a) { int voices, n, frames; double glide; FILE *f = fopen(a[1], "rb"), *o = fopen(a[2], "wb"); double ns = 0; long total = 0;
  while (fread(&voices, 4, 1, f) == 1) { fread(&frames, 4, 1, f); fread(&glide, 8, 1, f); fread(&n, 4, 1, f); float (*e)[4] = malloc(n * 16); fread(e, 16, n, f); keys_init(&k, 1, 48000, malloc(keys_room(&k, 1, 48000) + 1)); k.par[0] = voices; k.par[1] = glide; int at = 0;
    for (int b = 0; b < frames; b += 128) { memset(k.in, 0, sizeof k.in); for (; at < n && e[at][0] < b + 128; at++) for (int j = 0; j < 3; j++) k.in[j][0][(int)e[at][0] - b] = e[at][j + 1]; struct timespec x, y; clock_gettime(CLOCK_MONOTONIC, &x); keys_process(&k, 1, b, 128); clock_gettime(CLOCK_MONOTONIC, &y); ns += (y.tv_sec - x.tv_sec) * 1e9 + y.tv_nsec - x.tv_nsec; total += 128; for (int j = 0; j < 17; j++) fwrite(k.out[j][0], 4, 128, o); } }
  fprintf(stderr, "%.1f us per block of 128 for 4 voices\\n", ns / total * 128 / 1000); return 0; }`,
);
const R = make(),
  frames = 48000 - (48000 % 128),
  jobs = [],
  bytes = [];
for (let seed = 1; seed <= 240; seed++) {
  // one event per sample, single precision as a cable carries it
  const voices = 1 + (seed % 4),
    glide = seed % 3 ? 0 : Math.fround(0.05 * (1 + (seed % 5))),
    last = { at: -1 };
  const ev = tune(seed, frames, seed % 2 ? 1 : 240, seed % 2 ? 290 : 3000)
    .filter((e) => e[0] !== last.at && ((last.at = e[0]), true))
    .map((e) => e.map(Math.fround));
  jobs.push({ voices, glide, ev });
  const head = Buffer.alloc(20);
  (head.writeInt32LE(voices, 0), head.writeInt32LE(frames, 4), head.writeDoubleLE(glide, 8), head.writeInt32LE(ev.length, 16));
  bytes.push(head, Buffer.from(new Float32Array(ev.flat()).buffer));
}
fs.writeFileSync(dir + "/in", Buffer.concat(bytes));
execFileSync("cc", [
  "-std=gnu11",
  "-O3",
  "-ffp-contract=off",
  "-w",
  "-I" + path.join(here, "../../packages/plugin/native"),
  "-I" + dir,
  "-o",
  dir + "/m",
  dir + "/m.c",
  "-lm",
]);
execFileSync(dir + "/m", [dir + "/in", dir + "/out"], { stdio: "inherit" });
const raw = fs.readFileSync(dir + "/out"),
  all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
let at = 0,
  worst = 0,
  moved = 0;
for (const { voices, glide, ev } of jobs) {
  const js = play(R, ev, frames, 4 && voices, 48000, glide),
    names = ["pitch", "gate", "velocity", "trig"];
  for (let b = 0; b < frames; b += 128)
    for (let j = 0; j < 17; j++, at += 128) {
      const want = j === 16 ? js.bend[0] : js[names[j >> 2]][j & 3];
      if (want)
        for (let i = 0; i < 128; i++) {
          const d = Math.abs(want[b + i] - all[at + i]);
          if (!(d <= worst)) worst = d;
          if (want[b + i]) moved++;
        }
    }
}
console.log(
  `240 tunes, ${jobs.reduce((n, j) => n + j.ev.length, 0)} events: the C differs from the JavaScript by at most ${worst} (${moved} values that are not 0); ${made.c.split("\n").length} lines of C, none by hand`,
);
fs.rmSync(dir, { recursive: true });
