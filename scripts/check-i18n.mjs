// App copy belongs in the shared catalogues. Ignore comments and test fixtures.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const han = /\p{Script=Han}/u;
for (const app of ["web", "daw-studio", "staffroom", "skiff-rack", "dj-booth"]) {
  const root = join("apps", app, "src");
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.(ts|tsx|astro)$/.test(file) || /\.(test|spec)\.tsx?$/.test(file)) continue;
    const path = join(root, file);
    const source = readFileSync(path, "utf8");
    if (!han.test(source)) continue;
    const report = (line) => {
      console.error(`${path}:${line}: move translated copy to apps/i18n/${app}/`);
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
