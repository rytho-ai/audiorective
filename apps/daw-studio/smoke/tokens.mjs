// Token-only look: every colour of the studio is a custom property from theme.css. This scans src/**/*.css and the .ts sources
// for literal colours (hex, rgb()/hsl()/oklch()/..., CSS named colours) and fails with file:line for each one outside the allowlist.
// No browser needed.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");

// files that may hold literals, with the reason
const ALLOW = {
  "theme.css": "the one place themes define their colours",
  "colors.ts": "track identity palette: the same in every theme by design",
};

const NAMED = [
  "white", "black", "red", "green", "blue", "yellow", "orange", "purple", "pink", "gray", "grey", "cyan", "magenta", "silver", "gold",
  "navy", "teal", "lime", "maroon", "olive", "aqua", "fuchsia", "brown", "tomato", "coral", "crimson", "violet", "indigo", "salmon",
]; // prettier-ignore
const FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
const HEX = /#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3,4}\b/i;
const NAME = new RegExp(`(?<![\\w-])(?:${NAMED.join("|")})(?![\\w-])`, "i");

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });

const hits = [];
const allowed = new Set();
for (const file of walk(SRC)) {
  const rel = relative(SRC, file);
  const isCss = file.endsWith(".css");
  const isTs = file.endsWith(".ts");
  if (!isCss && !isTs) continue;
  const base = rel.split("/").pop();
  if (ALLOW[base] && rel === base) {
    allowed.add(`${rel}: ${ALLOW[base]}`);
    continue;
  }
  let inBlock = false;
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((raw, i) => {
      let line = raw;
      // drop comments (block comments may span lines)
      if (inBlock) {
        const end = line.indexOf("*/");
        if (end < 0) return;
        line = line.slice(end + 2);
        inBlock = false;
      }
      line = line.replace(/\/\*.*?\*\//g, "");
      const open = line.indexOf("/*");
      if (open >= 0) {
        line = line.slice(0, open);
        inBlock = true;
      }
      if (isTs) line = line.replace(/(^|[^:])\/\/.*$/, "$1");
      // CSS: scan declarations, including value continuation lines; the selector part before a "{" is skipped (an #id is not a colour).
      // TS: only string literals
      let scan;
      if (isCss) scan = line.slice(line.lastIndexOf("{") + 1).replace(/var\([^)]*\)/g, "");
      else scan = (line.match(/(["'`])(?:\\.|(?!\1).)*\1/g) ?? []).join(" ");
      // named colours: any declaration value in CSS; in TS only a string that is exactly a colour name (class names like "white" are not).
      // "gold" is also a skin id and its English name, so a TS string may say it.
      const named = isCss
        ? scan.match(NAME)
        : (line.match(/(["'`])(?:\w+)\1/g) ?? [])
            .map((q) => q.slice(1, -1))
            .find((w) => NAMED.includes(w.toLowerCase()) && w.toLowerCase() !== "gold");
      const found = scan.match(FN) || scan.match(HEX) || (named ? [named] : null);
      if (found) hits.push(`${rel}:${i + 1}: ${found[0]}   ${raw.trim()}`);
    });
}

if (hits.length) {
  console.error(`FAIL tokens: ${hits.length} literal colour(s) outside theme.css; move them to tokens\n  ${hits.join("\n  ")}`);
  process.exit(1);
}
console.log(`ok tokens: no literal colours outside the allowlist (${[...allowed].join("; ")})`);
