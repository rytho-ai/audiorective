import { cpSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const catalog = JSON.parse(readFileSync("catalog.json", "utf8"));
const filters = catalog.map(({ app }) => "--filter=@audiorective/" + app);
execFileSync("pnpm", ["--workspace-concurrency=3", "--filter=@audiorective/sound-atlas", ...filters, "run", "build"], { stdio: "inherit" });
for (const { app } of catalog) {
  const path = "../" + app + "/dist";
  cpSync(app === "guitar-studio" ? path + "/" + app : path, "dist/" + app, { recursive: true });
}

// Guitar Studio's optional online typefaces cannot block an offline collection.
const guitar = "dist/guitar-studio/index.html";
writeFileSync(guitar, readFileSync(guitar, "utf8").replace(/<link\s[^>]*https:\/\/fonts\.[^>]+>/g, ""));
