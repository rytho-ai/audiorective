// Skill shape guard: a SKILL.md loads whole when its skill triggers, so it has a size budget (AGENTS.md "SKILL.md shape").
// Fails with `file:line` for each skill under skills/*/SKILL.md that has
//   - more than MAX_LINES lines;
//   - a body (everything after the frontmatter) over its byte budget in BODY_BUDGETS, counted with runs of spaces collapsed
//     (prettier's table padding is layout, not content: it added ~14.6 KB to the audiorective body after #118);
//   - a body line over MAX_LINE_CHARS characters after runs of spaces collapse (prettier pads Markdown tables; padding does not count);
//   - a frontmatter `description` over its limit (the Agent Skills spec caps it at 1024 characters; see DESCRIPTION_LIMITS).
// Raising a budget is a deliberate edit to the tables below, with a reason.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const MAX_LINES = 300;
export const MAX_LINE_CHARS = 400;
/** Agent Skills spec (agentskills.io/specification): `description` is at most 1024 characters. */
export const SPEC_DESCRIPTION_LIMIT = 1024;

/** Body byte budget per skill: today's size plus headroom. Skills missing here use DEFAULT_BODY_BUDGET. */
export const BODY_BUDGETS = {
  audiorective: {
    bytes: 45_000,
    reason: "body content is ~40 KB after the 2026-12 slim (measured at 39 KB vs 94 KB: same correctness, -12.7% cost); ~12% headroom",
  },
  "audio-processor-authoring": { bytes: 12_000, reason: "body content is under 8.1 KB; a focused authoring guide, ~50% headroom" },
};
export const DEFAULT_BODY_BUDGET = { bytes: 12_000, reason: "default for a new skill; add an entry with a reason to raise it" };

/** Description limit per skill when it is deliberately above the spec's 1024. */
export const DESCRIPTION_LIMITS = {
  audiorective: {
    chars: 1400,
    reason: "currently 1344, above the spec's 1024; trigger evals pass at this length, so shortening is a separate, measured change",
  },
};

/** Split a SKILL.md into its frontmatter lines, description text and body (with the 1-based line the body starts on). */
export function parseSkill(text) {
  const lines = text.split("\n");
  if (lines[0].trim() !== "---") return { frontmatter: [], description: "", bodyStart: 1, bodyLines: lines, hasFrontmatter: false };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  const frontmatter = lines.slice(1, end < 0 ? lines.length : end);
  const descIdx = frontmatter.findIndex((l) => /^description:/.test(l));
  let description = "";
  if (descIdx >= 0) {
    const first = frontmatter[descIdx].replace(/^description:\s*/, "");
    const parts = /^[>|][+-]?$/.test(first.trim()) || first.trim() === "" ? [] : [first.replace(/^(["'])(.*)\1$/, "$2")];
    for (let i = descIdx + 1; i < frontmatter.length && !/^\S/.test(frontmatter[i]); i++) parts.push(frontmatter[i].trim());
    description = parts.filter(Boolean).join(" ");
  }
  const bodyStart = end < 0 ? lines.length + 1 : end + 2;
  return { frontmatter, description, bodyStart, bodyLines: lines.slice(bodyStart - 1), hasFrontmatter: true };
}

/** Problems for one skill: `[{ line, message }]`. `name` selects the budgets; the options override them (for tests). */
export function checkSkill(name, text, options = {}) {
  const maxLines = options.maxLines ?? MAX_LINES;
  const maxLineChars = options.maxLineChars ?? MAX_LINE_CHARS;
  const budget = options.bodyBytes ?? (BODY_BUDGETS[name] ?? DEFAULT_BODY_BUDGET).bytes;
  const descLimit = options.descriptionChars ?? DESCRIPTION_LIMITS[name]?.chars ?? SPEC_DESCRIPTION_LIMIT;
  const problems = [];
  const { description, bodyStart, bodyLines } = parseSkill(text);

  const lineCount = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
  if (lineCount > maxLines)
    problems.push({ line: maxLines + 1, message: `${lineCount} lines; the limit is ${maxLines}. Move depth into a reference doc.` });

  const bodyBytes = Buffer.byteLength(bodyLines.map((l) => l.replace(/ {2,}/g, " ")).join("\n"), "utf8");
  if (bodyBytes > budget)
    problems.push({
      line: bodyStart,
      message: `body is ${bodyBytes} bytes (spaces collapsed); the budget is ${budget} (BODY_BUDGETS in scripts/check-skill-shape.mjs). Move depth into a reference doc.`,
    });

  bodyLines.forEach((raw, i) => {
    const length = raw.replace(/ {2,}/g, " ").length;
    if (length > maxLineChars)
      problems.push({
        line: bodyStart + i,
        message: `line is ${length} characters (spaces collapsed); the limit is ${maxLineChars}. Split it or move it to a reference.`,
      });
  });

  if (description.length > descLimit)
    problems.push({
      line: 1,
      message: `description is ${description.length} characters; the limit is ${descLimit}${descLimit === SPEC_DESCRIPTION_LIMIT ? " (Agent Skills spec)" : " (DESCRIPTION_LIMITS)"}.`,
    });
  return problems;
}

/** Skill directories under `base/skills` that have a SKILL.md, sorted. */
export function skillFiles(base = root) {
  const dir = join(base, "skills");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .filter((name) => existsSync(join(dir, name, "SKILL.md")))
    .map((name) => ({ name, file: join(dir, name, "SKILL.md") }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2] ?? root;
  let failures = 0;
  const skills = skillFiles(base);
  for (const { name, file } of skills) {
    for (const p of checkSkill(name, readFileSync(file, "utf8"))) {
      console.error(`${file.slice(base.length + 1)}:${p.line}: ${p.message}`);
      failures++;
    }
  }
  if (skills.length === 0) {
    console.error("check:skill-shape: no skills/*/SKILL.md found.");
    process.exit(1);
  }
  if (failures > 0) {
    console.error(`\ncheck:skill-shape: ${failures} problem${failures === 1 ? "" : "s"}.`);
    process.exit(1);
  }
  console.log(`check:skill-shape: ${skills.length} skills within budget.`);
}
