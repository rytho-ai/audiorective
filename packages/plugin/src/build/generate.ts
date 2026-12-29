import { dspSpecOf, type DspSpec } from "@audiorective/core/internal";
import type { JackRef, Plugin, PluginParamInfo } from "../definePlugin";
import { KEY_JACKS, KEY_MONO } from "../definePlugin";
import { KEY_KERNEL } from "@audiorective/midi/internal";
import { KernelError } from "./errors";
import { kernelToC as convert } from "./kernelToC";

interface KernelC {
  /** The C text. */
  c: string;
  /** What its functions and types start with. */
  name: string;
  /** Report keys in the order of their numbers; `*` stands for a number in the key. */
  reports: string[];
}
const kernelToC = convert as (spec: DspSpec, name: string | undefined, options: { states: number; live: false; reportBase: number }) => KernelC;

const MIX = "voice-mix"; // core's VoiceMix is built from native nodes; its C is written by hand below
const quote = (s: string) => JSON.stringify(s);
/** A number as C writes it. A large whole one comes as 3.4e+38, which takes no ".0". */
const real = (x: number) => (/[.e]/.test(String(x)) ? String(x) : `${x}.0`);

/** The note rules as C, for `native/keys.h`. */
function keysC(): string {
  const inputs = ["a", "b", "t"].map((key) => ({ key, voices: false }));
  const spec = { type: "ar_keys", kernel: KEY_KERNEL, inputs, outputs: [], params: [], mods: [] } as unknown as DspSpec;
  return kernelToC(spec, "ar_keys", { states: 1, live: false, reportBase: 0 }).c;
}

/** The license notices its modules carry: comments that begin with an exclamation mark in the text of a kernel. They have to go with every copy of the plugin. */
export function noticesOf(plugin: Plugin): string[] {
  const found = Object.values(plugin.modules).flatMap((T) => [...(dspSpecOf(T)?.kernel.prelude ?? "").matchAll(/\/\*!([^]*?)\*\//g)].map((m) => m[1]!.trim()));
  return [...new Set(found)];
}

/** Turns a plugin into `synth.h`. Throws `KernelError` with every module that has no plugin version. */
export function generateSynth(plugin: Plugin): string {
  const names = Object.keys(plugin.modules);
  const isMix = (m: string) => plugin.modules[m]!.type === MIX;
  const problems: string[] = [];
  const specs = new Map<string, DspSpec>();
  const kernels = new Map<string, KernelC>();
  const reports: { module: string; key: string }[] = [];
  const voicesOf = (m: string) => (Object.values(plugin.modules[m]!.describe().jacks).some((j) => j.voices) ? plugin.voices : 1);
  for (const m of names) {
    if (isMix(m)) continue;
    const T = plugin.modules[m]!;
    const spec = dspSpecOf(T);
    if (!spec) {
      problems.push(`${m}: ${T.title} is not a dsp() module, so it has no plugin version. Use a module defined with dsp`);
      continue;
    }
    specs.set(m, spec);
    if (kernels.has(T.type)) {
      if (kernels.get(T.type)!.reports.length) problems.push(`${m}: ${T.title} reports to the page, so a plugin can hold only one of it`);
      continue;
    }
    try {
      const c = kernelToC(spec, undefined, { states: voicesOf(m), live: false, reportBase: reports.length });
      kernels.set(T.type, c);
      reports.push(...c.reports.map((key) => ({ module: m, key })));
    } catch (error) {
      if (!(error instanceof KernelError)) throw error;
      problems.push(`${m}: ${error.message}`);
    }
  }
  if (problems.length) throw new KernelError(`"${plugin.name}" cannot become a plugin:\n${problems.map((p) => `  ${p}`).join("\n")}`);

  const order: string[] = [];
  const left = new Set(names);
  while (left.size) {
    const next = [...left].find((m) => plugin.cables.every(([a, b]) => b.module !== m || !left.has(a.module)))!;
    order.push(next);
    left.delete(next);
  }
  const kernel = (m: string) => kernels.get(plugin.modules[m]!.type)!;
  const port = (m: string, dir: "inputs" | "outputs", jack: string) => specs.get(m)![dir].findIndex((p) => p.key === jack);
  const track = (r:JackRef)=>plugin.kind==="effect" && r.module==="input";
  const voiced = (r: JackRef) => track(r)?false:
    r.module === "keys" ? !KEY_MONO.includes(r.jack) : r.module !== "out" && plugin.modules[r.module]!.describe().jacks[r.jack]!.voices === true;
  const source = (r: JackRef) => track(r)? `s->host_input[${["left","right","tempo","beat"].indexOf(r.jack)}]` :
    r.module === "keys"
      ? `s->keys.out[${KEY_JACKS.indexOf(r.jack as "pitch")}]`
      : isMix(r.module)
        ? `s->${r.module}.out + ${r.jack === "left" ? 0 : 1}`
        : `s->${r.module}.out[${port(r.module, "outputs", r.jack)}]`;
  const target = (r: JackRef) => (isMix(r.module) ? `s->${r.module}.in` : `s->${r.module}.in[${port(r.module, "inputs", r.jack)}]`);
  // cables into one jack add up, in single precision and in the order given, as in the browser; one signal reaches every voice
  const arrive = (to: string, voices: number, cables: readonly JackRef[]) =>
    cables
      .map(
        (a, i) =>
          `  for (int v = 0; v < ${voices}; v++) for (int i = 0; i < n; i++) (${to})[v][i] ${i ? "+=" : "="} (${source(a)})[${voiced(a) ? "v" : 0}][i];\n`,
      )
      .join("");
  const into = (module: string) => {
    const jacks = new Map<string, JackRef[]>();
    for (const [a, b] of plugin.cables) if (b.module === module) jacks.set(b.jack, [...(jacks.get(b.jack) ?? []), a]);
    return [...jacks];
  };
  const KEYS = { glide: "s->keys.k.v_glide", bend: "s->keys.range" } as Record<string, string>;
  const place = (m: string, param: string) =>
    m === "keys" ? KEYS[param]! : isMix(m) ? `s->${m}.${param}` : `s->${m}.par[${specs.get(m)!.params.findIndex((p) => p.key === param)}]`;
  const amount = (p: Pick<PluginParamInfo, "spec">, v: number | string | boolean) => (typeof v === "string" ? p.spec.choices!.indexOf(v) : Number(v));
  const knob = (p: PluginParamInfo) => {
    const names = p.spec.choices ?? (typeof p.spec.default === "boolean" ? ["off", "on"] : []);
    if (names.length > 32) throw new KernelError(`params.${p.id}: a plugin knob has at most 32 choices; this has ${names.length}`);
    const [min, max] = names.length ? [0, names.length - 1] : [p.spec.min ?? 0, p.spec.max ?? 1];
    const unit = p.spec.unit && p.spec.unit !== "normalized" ? p.spec.unit : "";
    return `  {${[p.id, `${p.module}.${p.param}`, p.label, unit].map(quote).join(", ")}, ${p.spec.scale === "log" ? 1 : 0}, ${real(names.length ? 0 : (p.spec.step ?? 0))}, ${names.length}, {${names.map(quote).join(", ") || "0"}}, ${real(min)}, ${real(max)}, ${real(amount(p, p.start))}},`;
  };
  const data = Object.entries(plugin.data).map(([id, d]) => {
    const tables = Object.entries(specs.get(d.module)!.kernel.tables ?? {});
    const i = tables.findIndex(([k]) => k === d.table);
    if (i < 0) throw new KernelError(`data.${id}: ${d.module} has no table "${d.table}"; it has ${tables.map(([k]) => k).join(", ") || "none"}`);
    const start = d.start && Array.from(d.start, (x) => `${real(Math.fround(x))}f`).join(",");
    return {
      id,
      start,
      startLength: d.start?.length ?? 0,
      max: tables[i]![1].length,
      bits: d.length ? 16 : 32,
      table: `&s->${d.module}.tab[${i}]`,
      length: d.length ? `${place(d.module, d.length)} = (float)n;` : "(void)n;",
    };
  });
  const mixes = names.filter(isMix);
  const settings = (m: string) =>
    Object.entries(plugin.settings[m] ?? {})
      .map(([p, v]) => ` ${place(m, p)} = (float)${real(amount({ spec: plugin.modules[m]!.describe().params[p]! }, v))};`)
      .join("");
  const keySettings = Object.entries(plugin.settings.keys ?? {})
    .map(([p, v]) => (p === "voices" ? ` keys_voices(&s->keys, ${real(Number(v))});` : ` ${place("keys", p)} = (float)${real(Number(v))};`))
    .join("");
  const n = plugin.params.length;

  return `/* ${plugin.name}: generated by @audiorective/plugin/build; do not edit */
${noticesOf(plugin)
  .map((text) => `/*!\n${text}\n*/\n`)
  .join("")}#include "rt.h"
${keysC()}
#include "keys.h"
#define TRACK_FX ${plugin.kind==="effect"?1:0}
#define PLUG_NAME ${quote(plugin.name)}
#define PLUG_ID ${quote(plugin.id)}
#define PLUG_VENDOR ${quote(plugin.vendor)}
#define PLUG_ABOUT ${quote(plugin.description)}
#define PLUG_VERSION ${quote(plugin.version)}
#define VOICES ${plugin.voices}
#define KNOBS ${n}
#define DATA_COUNT ${data.length}
${[...kernels.values()].map((k) => k.c).join("\n")}
/* path: the module param it turns */
typedef struct { const char *id, *path, *label, *unit; int log; double step; int steps; const char *names[32]; double min, max, def; } Knob;
static const Knob KNOB[KNOBS + 1] = {
${plugin.params.map(knob).join("\n")}
};
typedef struct { const char *module, *key; } ReportKey;
static const ReportKey REPORT[] = {${reports.map((r) => `{${quote(r.module)}, ${quote(r.key)}}`).join(", ") || '{"", ""}'}};
/* VoiceMix: the voices folded to two sides; the level moves in a straight line across a quantum */
typedef struct { float in[VOICES][128], out[2][128], level, was, spread; } Mix;
static void mix_process(Mix *m, int at, int n) {
  float l[VOICES], r[VOICES];
  for (int v = 0; v < VOICES; v++) { const float pan = VOICES > 1 ? m->spread * (2.0f * (float)v / (float)(VOICES - 1) - 1.0f) : 0.0f; l[v] = pan > 0 ? 1 - pan : 1; r[v] = pan < 0 ? 1 + pan : 1; }
  for (int i = 0; i < n; i++) {
    const float g = m->was + (m->level - m->was) * (float)(at + i + 1) / 128.0f;
    float a = 0, b = 0;
    for (int v = 0; v < VOICES; v++) { a += m->in[v][i] * l[v]; b += m->in[v][i] * r[v]; }
    m->out[0][i] = a * g; m->out[1][i] = b * g;
  }
}
typedef struct { Keys keys; ${plugin.kind==="effect"?"float host_input[4][1][128];":""} ${names.map((m) => (isMix(m) ? `Mix ${m};` : `${kernel(m).name}_t ${m};`)).join(" ")} double sr, glide, knob[KNOBS + 1]; int64_t frame; } Synth;
typedef struct { const char *id; int max, bits; const float *start; int start_len; } DataEntry;
${data.map((d, i) => (d.start ? `static const float START_${i}[] = {${d.start}};\n` : "")).join("")}
static const DataEntry DATA[DATA_COUNT + 1] = {${data.map((d, i) => `{${quote(d.id)}, ${d.max}, ${d.bits}, ${d.start ? `START_${i}` : "0"}, ${d.startLength}}`).join(", ") || "{0}"}};
static Table *data_table(Synth *s, int i) { (void)s; switch (i) { ${data.map((d, i) => `case ${i}: return ${d.table};`).join(" ")} } return 0; }
static void data_length(Synth *s, int i, int n) { (void)s; (void)n; switch (i) { ${data.map((d, i) => `case ${i}: ${d.length} break;`).join(" ")} } }
/* fills the shared tables; once, before the first synth is made */
static void synth_tables(void) { ${[...kernels.values()].map((k) => `${k.name}_tables();`).join(" ")} }
static void synth_put(Synth *s) { (void)s; ${plugin.params.map((p, i) => (p.module === "keys" && p.param === "voices" ? `keys_voices(&s->keys, s->knob[${i}]);` : `${place(p.module, p.param)} = (float)s->knob[${i}];`)).join(" ")} }
static void synth_was(Synth *s) { (void)s; ${mixes.map((m) => `s->${m}.was = s->${m}.level;`).join(" ")} }
/* the bytes of memory synth_init needs at this rate; writes over s */
static size_t synth_room(Synth *s, double sr) {
  size_t n = 0; (void)s; (void)sr;
${names
  .filter((m) => !isMix(m))
  .map((m) => `  n += ${kernel(m).name}_room(&s->${m}, ${voicesOf(m)}, sr);`)
  .join("\n")}
  return n;
}
/* mem: that many bytes, aligned to 16; the caller keeps them as long as the synth lives. Neither allocates, so it may run on the audio thread */
static void synth_init(Synth *s, double sr, char *mem) {
  memset(s, 0, sizeof *s); s->sr = sr; s->glide = 1 - exp(-128 / (0.01 * sr)); keys_init(&s->keys, VOICES, sr);${keySettings}
${names.map((m) => (isMix(m) ? `  s->${m}.level = ${real(Number(plugin.modules[m]!.describe().params.level!.default))};` : `  mem = ${kernel(m).name}_init(&s->${m}, ${voicesOf(m)}, sr, mem);`) + settings(m)).join("\n")}
  (void)mem;
  for (int i = 0; i < KNOBS; i++) s->knob[i] = KNOB[i].def;
  synth_put(s); synth_was(s);
}
/* n frames that stay inside one 128-frame quantum of the engine's own count, as the browser renders them. target: the knob values wanted now. */
static void synth_process(Synth *s, const double *target, float *l, float *r, int n) {
  const int at = (int)(s->frame & 127);
  if (at == 0) {
    synth_was(s);
    for (int i = 0; i < KNOBS; i++) { const double d = target[i] - s->knob[i]; s->knob[i] = KNOB[i].steps || KNOB[i].step > 0 || fabs(d) < 1e-6 * (KNOB[i].max - KNOB[i].min) ? target[i] : s->knob[i] + d * s->glide; }
    synth_put(s);
  }
  const double f0 = (double)s->frame; (void)f0;
  keys_render(&s->keys, n);
${order
  .map(
    (m) =>
      into(m)
        .map(([jack, from]) => arrive(target({ module: m, jack }), plugin.modules[m]!.describe().jacks[jack]!.voices ? plugin.voices : 1, from))
        .join("") + (isMix(m) ? `  mix_process(&s->${m}, at, n);` : `  ${kernel(m).name}_process(&s->${m}, ${voicesOf(m)}, f0, n);`),
  )
  .join("\n")}
${into("out")
  .map(([jack, from]) => arrive(`(float (*)[128])${jack === "left" ? "l" : "r"}`, 1, from))
  .join("")}  s->frame += n;
}
`;
}
