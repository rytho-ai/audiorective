// does a changed rules file still become C, with both new things reachable, and does the C do the same as the JavaScript? node conv.mjs <folder> text|typed
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const [, , dir, kind] = process.argv,
  W = process.env.W,
  P = W + "/packages/plugin",
  { build } = await import(W + "/experiments/draw-synth/node_modules/esbuild/lib/main.js"),
  out = path.resolve(dir, "c");
fs.mkdirSync(out, { recursive: true });
const abs = path.resolve(dir),
  typed = kind === "typed";
const S = typed
  ? {
      imp: `import * as R from "${abs}/rules.ts"; const pre = R.RULES; const st = new Function("return { ...(" + String(R.newKeys) + ")(), t: 0 }");`,
      init: "s.voices = params.voices; s.sampleRate = sampleRate; s.legato = params.legato;",
      ev: "if (inputs.kind === 1) noteOn(s, inputs.a, inputs.b, s.t); else if (inputs.kind === 2) noteOff(s, inputs.a, -1); else if (inputs.kind === 3) setPedal(s, inputs.a); else if (inputs.kind === 4) setSostenuto(s, inputs.a); else if (inputs.kind === 5) allNotesOff(s);",
      set: "settle(s, v, s.t)",
      o: (v) => `outputs.p${v} = s.pitch[${v}]; outputs.g${v} = s.gate[${v}]; outputs.v${v} = s.velocity[${v}]; advance(s, ${v});`,
    }
  : {
      imp: `import { RULES as pre, SIZE } from "${abs}/rules.mjs"; const st = new Function("return { m: new Float64Array(" + SIZE + "), t: 0 }");`,
      init: "start(m, params.voices, sampleRate); m[LEGATO] = params.legato;",
      ev: "if (inputs.kind === 1) noteOn(m, inputs.a, inputs.b, s.t); else if (inputs.kind === 2) noteOff(m, inputs.a, -1); else if (inputs.kind === 3) pedal(m, inputs.a); else if (inputs.kind === 4) setSostenuto(m, inputs.a); else if (inputs.kind === 5) allOff(m);",
      set: "settle(m, v, s.t)",
      o: (v) => `outputs.p${v} = m[${v} * F + PITCH]; outputs.g${v} = m[${v} * F + GATE]; outputs.v${v} = m[${v} * F + VEL]; move(m, ${v});`,
    };
fs.writeFileSync(
  out + "/k.ts",
  `import { defineModule, dsp, jack, param } from "@audiorective/core"; ${S.imp} export { dspSpecOf } from "@audiorective/core/internal"; export { kernelToC } from "${P}/src/build/kernelToC.ts";
export const Mod = defineModule({ type: "keys", title: "K", params: { voices: param.number({ default: 3, min: 1, max: 3 }), legato: param.number({ default: 0, min: 0, max: 1 }) }, jacks: { kind: jack.controlIn(), a: jack.controlIn(), b: jack.controlIn(), ...Object.fromEntries([0,1,2].flatMap((v) => ["p","g","v"].map((k) => [k + v, jack.controlOut()]))) } as never,
dsp: dsp({ prelude: pre, state: st as never, sample: new Function("io", \`const { inputs, outputs, params, state: s, sampleRate } = io; ${typed ? "" : "const m = s.m;"} if (s.t === 0) { ${S.init} } for (let v = 0; v < 3; v++) ${S.set}; ${S.ev} ${[0, 1, 2].map(S.o).join(" ")} s.t += 1;\`) as never }) });`,
);
const patch = {
  name: "p",
  setup(b) {
    b.onLoad({ filter: /kernelToC\.ts$/ }, ({ path: f }) => {
      let s = fs.readFileSync(f, "utf8");
      for (const [a, z] of [
        ["const tag = args.map((a) => (", 'const tag = args.map((a) => (a.sym === "state" ? "s" : '],
        [
          '      if (a.t === "arr") {\n        m.scope[0]',
          '      if (a.sym === "state") {\n        m.scope[0].set(p.name.text, a);\n        return `${P}_state *s`;\n      }\n      if (a.t === "arr") {\n        m.scope[0]',
        ],
        ["...vs.map((v) => (", '...vs.map((v) => (v.sym === "state" ? "s" : '],
      ])
        s = s.replace(a, () => z);
      return { contents: s, loader: "ts" };
    });
  },
};
try {
  fs.symlinkSync(P + "/node_modules", out + "/node_modules");
} catch {}
try {
  await build({
    entryPoints: [out + "/k.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out + "/k.mjs",
    logLevel: "silent",
    external: ["typescript"],
    nodePaths: [P + "/node_modules"],
    plugins: [patch],
  });
  const m = await import(out + "/k.mjs"),
    c = m.kernelToC(m.dspSpecOf(m.Mod), undefined, { states: 1, live: false, reportBase: 0 }).c;
  const { play } = await import(abs + "/api.mjs");
  fs.writeFileSync(out + "/k.h", c);
  fs.writeFileSync(
    out + "/m.c",
    `#include "rt.h"\n#include <stdio.h>\n#include <stdlib.h>\nvoid host_report(int a,int b,int c,double d){}\n#include "k.h"\nstatic keys_t k; int main(int c, char **a){ keys_init(&k,1,48000,malloc(keys_room(&k,1,48000)+1)); k.par[0]=atoi(a[1]); k.par[1]=atoi(a[2]); int at,n; double x,y; int more=scanf("%d %d %lf %lf",&at,&n,&x,&y)==4; for(int b=0;b<atoi(a[3]);b+=128){ memset(k.in,0,sizeof k.in); for(;more&&at<b+128;more=scanf("%d %d %lf %lf",&at,&n,&x,&y)==4){k.in[0][0][at-b]=n;k.in[1][0][at-b]=x;k.in[2][0][at-b]=y;} keys_process(&k,1,b,128); for(int j=0;j<9;j++) fwrite(k.out[j][0],4,128,stdout);} return 0; }`,
  );
  execFileSync("cc", ["-std=gnu11", "-O2", "-ffp-contract=off", "-w", "-I" + P + "/native", "-I" + out, "-o", out + "/m", out + "/m.c", "-lm"], {
    stdio: "pipe",
  });
  let worst = 0;
  const names = { on: 1, off: 2, pedal: 3, sostenuto: 4, all: 5 };
  for (let seed = 1; seed <= 40; seed++) {
    let s = seed * 7919;
    const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 2 ** 32),
      ev = [],
      voices = 1 + (seed % 3),
      legato = seed % 2;
    let p = 0,
      q = 0;
    for (let at = 50; at < 12500; at += 1 + Math.floor(r() * 400)) {
      const x = r(),
        n = 55 + Math.floor(r() * 7);
      ev.push(
        x < 0.45
          ? [at, "on", n, Math.fround(r())]
          : x < 0.8
            ? [at, "off", n, 0]
            : x < 0.88
              ? [at, "pedal", (p = 1 - p), 0]
              : x < 0.97
                ? [at, "sostenuto", (q = 1 - q), 0]
                : [at, "all", 0, 0],
      );
    }
    const js = play({ voices, legato }, ev, 12800),
      raw = execFileSync(out + "/m", [voices, legato, 12800].map(String), {
        input: ev.map((e) => [e[0], names[e[1]], e[2], e[3]].join(" ")).join("\n"),
        maxBuffer: 1e9,
      }),
      f = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    let k = 0;
    for (let b = 0; b < 12800; b += 128)
      for (let j = 0; j < 9; j++, k += 128) {
        const v = Math.floor(j / 3);
        if (v < voices)
          for (let i = 0; i < 128; i++) {
            const d = Math.abs(js[["pitch", "gate", "velocity"][j % 3]][v][b + i] - f[k + i]);
            if (!(d <= worst)) worst = d;
          }
      }
  }
  console.log(dir, "becomes C; differs from its JavaScript by at most", worst);
} catch (e) {
  console.log(dir, "DOES NOT become C:", (e.stderr?.toString() || e.message).split("\n").slice(0, 2).join(" ").slice(0, 220));
}
