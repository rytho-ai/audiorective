// scripts/fetch-model.mjs: download an optional Beat This! model from the audiorective GitHub release into public/models and check its
// sha256 (public/models/NOTICES.md). Usage: node scripts/fetch-model.mjs final0   (pnpm --filter @audiorective/dj-booth model:final0)
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE = "https://github.com/rytho-ai/audiorective/releases/download/models-beat-this-1";
const MODELS = {
  final0: { file: "beat_this_final0.onnx", bytes: 83162637, sha256: "7fede05a33fd1458934f5ba9544e6799ab3156df22e0301f4091f2a5976d213f" },
};

const name = process.argv[2] ?? "final0";
const model = MODELS[name];
if (!model) {
  console.error(`Unknown model "${name}". Available: ${Object.keys(MODELS).join(", ")} (small0 is already in public/models).`);
  process.exit(1);
}
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "models", model.file);
if (existsSync(target)) {
  console.log(`${model.file} is already in public/models.`);
  process.exit(0);
}
const url = `${RELEASE}/${model.file}`;
console.log(`Downloading ${url} (${Math.round(model.bytes / 1048576)} MB) …`);
const res = await fetch(url);
if (!res.ok) {
  console.error(`Download failed: HTTP ${res.status}. Download it by hand from ${url} into public/models.`);
  process.exit(1);
}
const bytes = new Uint8Array(await res.arrayBuffer());
const sha = createHash("sha256").update(bytes).digest("hex");
if (sha !== model.sha256) {
  console.error(`Checksum mismatch: got ${sha}, expected ${model.sha256}. Nothing was written.`);
  process.exit(1);
}
await writeFile(`${target}.part`, bytes);
await rename(`${target}.part`, target);
console.log(`Saved public/models/${model.file}. Choose ${name} in Settings → Library.`);
