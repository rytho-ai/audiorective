import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en";
import { zhHant } from "../src/i18n/zh-hant";
import { detectLang, missingKeys, tEn } from "../src/i18n";

const SRC = join(__dirname, "..", "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") && !p.includes(`${join("src", "i18n")}`) ? [p] : [];
  });
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe("i18n tables", () => {
  it("English and Traditional Chinese have exactly the same keys", () => {
    expect(missingKeys()).toEqual({ missingZh: [], missingEn: [] });
    expect(Object.keys(zhHant).sort()).toEqual(Object.keys(en).sort());
  });

  it("every key has text in both languages", () => {
    for (const [k, v] of Object.entries(en)) expect(v.trim(), `en ${k}`).not.toBe("");
    for (const [k, v] of Object.entries(zhHant)) expect(v.trim(), `zh-Hant ${k}`).not.toBe("");
  });

  it("a translation fills the same {placeholders} as the English text", () => {
    for (const k of Object.keys(en) as Array<keyof typeof en>) expect(placeholders(zhHant[k]), k).toEqual(placeholders(en[k]));
  });

  it("every key the code asks for exists (including count keys: base.one and base.other)", () => {
    const literal = /\b(?:t|tr|tEn|tk)\(\s*"([\w.]+)"/g;
    const counted = /\btn\(\s*"([\w.]+)"/g;
    const missing: string[] = [];
    for (const f of files(SRC)) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(literal)) if (!(m[1]! in en)) missing.push(`${f}: ${m[1]}`);
      for (const m of src.matchAll(counted)) for (const k of ["one", "other"]) if (!(`${m[1]}.${k}` in en)) missing.push(`${f}: ${m[1]}.${k}`);
    }
    expect(missing).toEqual([]);
  });

  it("dynamic keys have an entry for every id they can take", async () => {
    const { SPECS, CATEGORIES } = await import("../src/modules/specs");
    const { SKINS } = await import("../src/ui/skins");
    const { FACTORY } = await import("../src/patch/factory");
    const need = [
      ...Object.keys(SPECS).map((id) => `blurb.${id}`),
      ...CATEGORIES.map((c) => `cat.${c}`),
      ...SKINS.map((s) => `skin.${s.id}`),
      ...FACTORY.map((f) => `factory.${f.id}`),
    ];
    expect(need.filter((k) => !(k in en))).toEqual([]);
  });

  it("tEn ignores the active language and fills placeholders", () => {
    expect(tEn("rack.deleted", { title: "VCO" })).toBe("VCO deleted.");
  });
});

describe("default language", () => {
  it("follows the browser: any zh is Traditional Chinese, everything else English", () => {
    expect(detectLang(["zh-TW", "en"])).toBe("zh-Hant");
    expect(detectLang(["zh-CN"])).toBe("zh-Hant");
    expect(detectLang(["zh"])).toBe("zh-Hant");
    expect(detectLang(["en-US", "zh-TW"])).toBe("en");
    expect(detectLang(["ja"])).toBe("en");
    expect(detectLang([])).toBe("en");
    expect(detectLang(undefined)).toBe("en");
  });
});
