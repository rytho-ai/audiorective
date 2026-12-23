import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GM_DRUMS, INSTRUMENTS } from "@audiorective/score";
import { en } from "@audiorective/i18n/staffroom/en";
import { zh } from "@audiorective/i18n/staffroom/zh";
import { PROBLEM_CODES } from "../src/repeat-text";
import { TEMPLATES } from "../src/templates";
import { detectLanguage, historyLabel, language, onLanguageChange, setLanguage, STORAGE_KEY, t, translate } from "../src/i18n";
import { labelIn } from "../src/i18n/labels";
import { droppedLabel } from "../src/import-report";
import { measureRanges, statusText, toolWords } from "../src/external-agent";
import { instrumentName, keyLabel } from "../src/names";
import { problemText } from "../src/repeat-text";

const ROOT = join(__dirname, "..");
const SRC = join(ROOT, "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
const texts = (m: (typeof en)[keyof typeof en]) => (typeof m === "string" ? [m] : [m.one, m.other]);
const CJK = /[　-〿㐀-鿿＀-￯]/;

afterEach(() => setLanguage("zh-Hant"));

describe("the message tables", () => {
  it("English and Traditional Chinese have exactly the same ids", () => {
    const zhIds = Object.keys(zh).sort();
    const enIds = Object.keys(en).sort();
    expect(enIds.filter((k) => !(k in zh))).toEqual([]);
    expect(zhIds.filter((k) => !(k in en))).toEqual([]);
    expect(enIds).toEqual(zhIds);
  });

  it("every message has text in both languages, and no English message contains Chinese", () => {
    for (const [id, message] of Object.entries(zh)) expect(message.trim(), `zh ${id}`).not.toBe("");
    for (const [id, message] of Object.entries(en)) {
      for (const text of texts(message)) {
        expect(text.trim(), `en ${id}`).not.toBe("");
        expect(CJK.test(text), `en ${id} has Chinese: ${text}`).toBe(false);
      }
    }
  });

  it("a translation fills the same {placeholders} as the Chinese text", () => {
    for (const id of Object.keys(zh) as (keyof typeof zh)[])
      for (const text of texts(en[id])) expect(placeholders(text), id).toEqual(placeholders(zh[id]));
  });

  it("English plurals pick one for 1 and other for anything else", () => {
    expect(translate("en", "parts.measures", { n: 1 })).toBe("1 measure");
    expect(translate("en", "parts.measures", { n: 8 })).toBe("8 measures");
    expect(translate("zh-Hant", "parts.measures", { n: 8 })).toBe("8 小節");
  });

  it("every id the code asks for exists", () => {
    const literal = /\bt\(\s*"([\w.]+)"/g;
    const missing: string[] = [];
    for (const f of files(SRC).filter((p) => p.endsWith(".ts") && !p.includes(join("src", "i18n")))) {
      const source = readFileSync(f, "utf8");
      for (const m of source.matchAll(literal)) if (!(m[1]! in zh)) missing.push(`${relative(ROOT, f)}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });

  it("every data-i18n id in index.html exists", () => {
    const html = readFileSync(join(ROOT, "index.html"), "utf8");
    const used = [...html.matchAll(/data-i18n(?:-html|-title|-aria|-placeholder)?="([\w.]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(100);
    expect(used.filter((id) => !(id in zh))).toEqual([]);
  });

  it("the ids built from data have a message for every value they can take", () => {
    const need = [
      ...Object.keys(INSTRUMENTS).map((id) => `inst.${id}`),
      ...GM_DRUMS.map((d) => `drum.${d.id}`),
      ...["64", "32", "16", "8", "q", "h", "w"].map((d) => `dur.${d}`),
      ...TEMPLATES.flatMap((tpl) => ["name", "hint", "title"].map((p) => `tpl.${tpl.id}.${p}`)),
      ...PROBLEM_CODES.map((c) => `repeat.problem.${c}`),
      ...["propose", "live"].map((m) => `agent.hint.${m}`),
      ...["default", "velocity", "gain", "both"].map((m) => `dyn.mode.${m}`),
      ...["bend", "slide", "legato", "pm", "vibrato"].map((k) => `marks.tech.${k}`),
      ...["enter", "pitch", "play", "mark", "download"].flatMap((s) => [`tour.${s}.title`, `tour.${s}.hint`]),
    ];
    expect(need.filter((id) => !(id in zh))).toEqual([]);
  });
});

describe("no Chinese is left in the source outside the Traditional Chinese table", () => {
  it("source files, styles and index.html are free of CJK characters", () => {
    const allowed = (p: string) => p.startsWith(join(SRC, "i18n", "zh")) || p === join(SRC, "i18n", "index.ts"); // the table and the languages' own names
    const found: string[] = [];
    for (const f of [...files(SRC), join(ROOT, "index.html")]) {
      if (!/\.(ts|css|html)$/.test(f) || allowed(f)) continue;
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          // The boot screen in index.html speaks before any module loads, so it carries its first line in both languages; it is
          // allowed only as exactly the table's "boot.app" (and checked to stay equal to it below).
          const rest = f.endsWith("index.html") ? line.replace(`"${zh["boot.app"]}"`, "") : line;
          if (CJK.test(rest)) found.push(`${relative(ROOT, f)}:${i + 1}: ${line.trim().slice(0, 80)}`);
        });
    }
    expect(found).toEqual([]);
  });
  it("the boot screen's first line in index.html is the tables' boot.app, in both languages", () => {
    const html = readFileSync(join(ROOT, "index.html"), "utf8");
    expect(html).toContain(`"${zh["boot.app"]}"`);
    expect(html).toContain(`"${en["boot.app"]}"`);
  });
});

describe("choosing the language", () => {
  const storage = (value?: string) => ({ getItem: (k: string) => (k === STORAGE_KEY ? (value ?? null) : null) });

  it("uses the saved choice before anything else", () => {
    expect(detectLanguage(storage("en"), ["zh-TW"])).toBe("en");
    expect(detectLanguage(storage("zh-Hant"), ["en-US"])).toBe("zh-Hant");
  });
  it("starts from the browser language: any zh is Traditional Chinese, everything else English", () => {
    for (const lang of ["zh-TW", "zh-Hant", "zh-HK", "zh", "zh-CN", "ZH-tw"]) expect(detectLanguage(storage(), [lang]), lang).toBe("zh-Hant");
    for (const lang of ["en-US", "en-GB", "fr-FR", "ja", ""]) expect(detectLanguage(storage(), [lang]), lang).toBe("en");
    expect(detectLanguage(storage(), [])).toBe("en");
  });
  it("ignores a saved value it does not know, and a storage that throws", () => {
    expect(detectLanguage(storage("klingon"), ["zh-TW"])).toBe("zh-Hant");
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
    };
    expect(detectLanguage(broken, ["en-US"])).toBe("en");
  });
  it("a switch is saved, applied to t(), and announced once", () => {
    const saved = new Map<string, string>();
    let calls = 0;
    const off = onLanguageChange(() => calls++);
    expect(language()).toBe("zh-Hant");
    expect(t("top.new")).toBe("新樂譜");
    setLanguage("en", { setItem: (k, v) => void saved.set(k, v) });
    expect(saved.get(STORAGE_KEY)).toBe("en");
    expect(language()).toBe("en");
    expect(t("top.new")).toBe("New score");
    setLanguage("en", { setItem: (k, v) => void saved.set(k, v) });
    expect(calls).toBe(1);
    off();
    setLanguage("zh-Hant", { setItem: () => {} });
    expect(calls).toBe(1);
  });
  it("a storage that refuses the write does not stop the switch", () => {
    setLanguage("en", {
      setItem: () => {
        throw new Error("full");
      },
    });
    expect(language()).toBe("en");
  });
});

describe("the English wording", () => {
  it("names instruments, keys and drum pieces in English", () => {
    setLanguage("en");
    expect(instrumentName("flute")).toBe("Flute");
    expect(instrumentName("clarinet")).toBe("Clarinet in B♭");
    expect(keyLabel({ fifths: -5, mode: "major" })).toBe("D♭ major");
    expect(keyLabel({ fifths: 0, mode: "minor" })).toBe("A minor");
  });
  it("words the agent panel, the activity log and repeat problems in English", () => {
    setLanguage("en");
    expect(statusText({ state: "connected", reason: null }, 7777).label).toBe("Connected");
    expect(toolWords({ tool: "run_operation", summary: "score.writeRange clip1" })).toBe("Rewrite measures");
    expect(measureRanges([1, 2, 3, 5])).toBe("1–3, 5");
    expect(problemText({ measure: 5, code: "nested-repeat", message: "" })).toMatch(/^Measure 6: /);
    expect(droppedLabel("grace note")).toBe("Grace notes");
    expect(droppedLabel("dynamic sf (kept as f)")).toBe("Dynamic sf (kept as f)");
  });
  it("keeps the connect commands the same in both languages apart from the folder placeholder", async () => {
    const { connectCommands } = await import("../src/external-agent");
    const zhCmd = connectCommands(7777, "http://localhost:5431");
    setLanguage("en");
    const enCmd = connectCommands(7777, "http://localhost:5431");
    expect(enCmd.build).toBe(zhCmd.build);
    expect(enCmd.register.replace("<repo path>", "X")).toBe(zhCmd.register.replace("<repo 路徑>", "X"));
  });
});

describe("history labels follow the language", () => {
  it("every message with no placeholder reads back to itself in the other language", () => {
    for (const id of Object.keys(zh) as (keyof typeof zh)[]) {
      if (placeholders(zh[id]).length) continue;
      const made = translate("zh-Hant", id);
      // two ids can read the same in Chinese (a menu button and an edit label): the label then follows the one made for the history, so
      // the check is that the English text is one of the English texts of the ids sharing the Chinese text
      const sharing = (Object.keys(zh) as (keyof typeof zh)[]).filter((k) => !placeholders(zh[k]).length && zh[k] === made);
      expect(
        sharing.map((k) => translate("en", k)),
        id,
      ).toContain(labelIn("en", made));
    }
  });

  it("a label made in Chinese reads in English after a switch, values kept, and back", () => {
    const made = [translate("zh-Hant", "cmd.enterRest"), translate("zh-Hant", "cmd.enterPitch", { name: "C#4" }), translate("zh-Hant", "op.voice")];
    expect(made.map((l) => labelIn("en", l))).toEqual([
      translate("en", "cmd.enterRest"),
      translate("en", "cmd.enterPitch", { name: "C#4" }),
      translate("en", "op.voice"),
    ]);
    setLanguage("en");
    expect(historyLabel(made[1]!)).toBe(translate("en", "cmd.enterPitch", { name: "C#4" }));
    // and back: a label made in English reads in Chinese with the same values
    const fret = translate("en", "cmd.enterFret", { string: 2, fret: 5 });
    setLanguage("zh-Hant");
    expect(historyLabel(fret)).toBe(translate("zh-Hant", "cmd.enterFret", { string: 2, fret: 5 }));
  });

  it("a label no message made (an agent's, or an old project's own) is left as written", () => {
    setLanguage("en");
    expect(historyLabel("Tighten the bridge")).toBe("Tighten the bridge");
    expect(historyLabel("把橋段改緊")).toBe("把橋段改緊");
  });

  it("a count in a label keeps its number and picks the plural of the new language", () => {
    const id = (Object.keys(zh) as (keyof typeof zh)[]).find((k) => typeof en[k] !== "string" && placeholders(zh[k]).includes("n"));
    if (!id) return;
    const made = translate("zh-Hant", id, { n: 1 });
    expect(labelIn("en", made)).toBe(translate("en", id, { n: 1 }));
  });
});
