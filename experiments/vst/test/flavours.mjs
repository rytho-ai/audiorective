// Plays every flavour and 400 shaken ones through the plugin's own code: none may be silent, clipped or far from the others in loudness.
import esbuild from "esbuild";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { here } from "../load.mjs";
import { rng } from "./signals.mjs";
await esbuild.build({
  entryPoints: [path.join(here, "mochi/ui/presets.ts")],
  bundle: true,
  format: "esm",
  outfile: path.join(here, "build/presets.mjs"),
  logLevel: "error",
});
const { FLAVOURS, shake } = await import(path.join(here, "build/presets.mjs"));
const knobs = JSON.parse(fs.readFileSync(path.join(here, "plugin/gen/mochi/knobs.json"), "utf8"));
const r = rng(11);
const all = [...Object.entries(FLAVOURS), ...Array.from({ length: 400 }, (_, i) => ["shaken " + i, shake(undefined, r).flavour])];
let out = 0;
const lines = all.map(
  ([name, f]) =>
    `${name}|` +
    knobs
      .map((k) => {
        const v = k.id in f ? (k.choices.length ? k.choices.indexOf(f[k.id]) : f[k.id]) : k.def;
        if (!(v >= k.min && v <= k.max)) (out++, console.log("out of range", name, k.id, v));
        return v;
      })
      .join(" "),
);
const part = (l) =>
  new Promise((done) => {
    const c = spawn(path.join(here, "build/flavours"));
    let t = "";
    c.stdout.on("data", (d) => (t += d));
    c.on("close", () => done(t));
    c.stdin.end(l.join("\n") + "\n");
  });
const n = Math.ceil(lines.length / 8);
const o = (await Promise.all(Array.from({ length: 8 }, (_, i) => part(lines.slice(i * n, i * n + n)))))
  .join("")
  .trim()
  .split("\n")
  .map((l) => l.split("|"));
for (const [n, db, peak, quiet, tail] of o.slice(0, 12))
  console.log(n.padEnd(14), db.padStart(6), "dB  peak", peak, " gaps", quiet, " end", tail, "dB");
const s = o
  .slice(12)
  .map((x) => +x[1])
  .sort((a, b) => a - b);
console.log(
  "shaken: quietest",
  s[0],
  "5%",
  s[20],
  "median",
  s[200],
  "95%",
  s[380],
  "loudest",
  s[399],
  "| highest peak",
  Math.max(...o.map((x) => +x[2])),
  "| out of range",
  out,
);
const by = {};
o.slice(12).forEach((x, i) => (by[all[12 + i][1]["grains.sound"]] ??= []).push(+x[1]));
for (const k in by) console.log(" ", k, (by[k].reduce((a, b) => a + b) / by[k].length).toFixed(1), "dB on average");
