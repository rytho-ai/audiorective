// The control: keys.h as it is, against the rules, sparse tunes only. usage: node control.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { make, play, tune } from "./rules.mjs";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keysh-"));
fs.writeFileSync(
  dir + "/m.c",
  `#include "rt.h"
#include <stdio.h>
void host_report(int a,int b,int c,double d){}
#include "keys.h"
int main(int c, char **a) { static Keys k; keys_init(&k, atoi(a[1]), 48000); int frames = atoi(a[2]), at, kind; double x, y; int more = scanf("%d %d %lf %lf", &at, &kind, &x, &y) == 4;
  for (int i = 0; i < frames; i++) { while (more && at <= i) { if (kind == 1) keys_on(&k, (int)x, y); else if (kind == 2) keys_off(&k, (int)x); else if (kind == 3) keys_pedal(&k, (int)x); else if (kind == 4) keys_all_off(&k); more = scanf("%d %d %lf %lf", &at, &kind, &x, &y) == 4; }
    keys_render(&k, 1); for (int v = 0; v < atoi(a[1]); v++) for (int j = 0; j < 3; j++) fwrite(&k.out[j][v][0], 4, 1, stdout); } return 0; }`,
);
execFileSync("cc", [
  "-std=gnu11",
  "-O2",
  "-w",
  "-include",
  "stdlib.h",
  "-I" + path.join(import.meta.dirname, "../../packages/plugin/native"),
  "-o",
  dir + "/m",
  dir + "/m.c",
  "-lm",
]);
const R = make(),
  frames = 24000,
  tally = {};
for (let seed = 1; seed <= 120; seed++) {
  const voices = 1 + (seed % 4),
    glide = seed % 3 ? 0 : 0.1,
    ev = tune(seed, frames, 240, 3000),
    js = play(R, ev, frames, voices, 48000, glide);
  const raw = execFileSync(dir + "/m", [voices, frames].map(String), { input: ev.map((e) => e.join(" ")).join("\n"), maxBuffer: 1e9 }),
    c = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  let bad = false;
  for (let i = 0; i < frames && !bad; i++)
    for (let v = 0; v < voices; v++)
      ["pitch", "gate", "velocity"].forEach((k, j) => (bad ||= Math.abs(js[k][v][i] - c[(i * voices + v) * 3 + j]) > 3e-4));
  const key = `${voices > 1 ? "several voices" : "one voice"}, ${glide ? "glide" : "no glide"}`;
  (tally[key] ??= [0, 0])[0] += bad;
  tally[key][1]++;
}
console.log("keys.h, tunes that differ of all:", tally);
fs.rmSync(dir, { recursive: true });
