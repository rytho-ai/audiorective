// App copy belongs in each app’s src/i18n directory. Ignore comments and test fixtures.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import ts from "typescript";

const han = /\p{Script=Han}/u;
for (const app of readdirSync("apps")) {
  const root = join("apps", app, "src");
  if (!existsSync(join(root, "i18n"))) continue;
  for (const file of readdirSync(root, { recursive: true })) {
    if (file.startsWith("i18n" + sep)) continue;
    if (!/\.(js|ts|tsx|astro)$/.test(file) || /\.(test|spec)\.[jt]sx?$/.test(file)) continue;
    const path = join(root, file);
    const source = readFileSync(path, "utf8");
    if (!han.test(source)) continue;
    const report = (line) => {
      console.error(`${path}:${line}: move translated copy to ${root}/i18n/`);
      process.exitCode = 1;
    };
    if (file.endsWith(".astro")) {
      source
        .replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ""))
        .split("\n")
        .forEach((line, i) => {
          if (han.test(line)) report(i + 1);
        });
      continue;
    }
    const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
    function visit(node) {
      if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) && han.test(node.text)) {
        report(tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
}
