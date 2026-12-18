// Copy each example app's build into the site's build, so the showroom can open it at /showroom/apps/<name>/.
// Run after `pnpm -r build` (Vercel's build command does): every app builds with a relative base, so it runs from that subpath.
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

export const SHOWROOM_APPS = [
  "daw-studio",
  "dj-booth",
  "slab-sampler",
  "skiff-rack",
  "guitar-studio",
  "draw-synth",
  "auto-pitch",
  "rhythm-game",
  "earshot-gallery",
];

const root = new URL("..", import.meta.url).pathname;
const site = join(root, "apps/web/dist");
if (!existsSync(site)) throw new Error("apps/web/dist is missing: build the site first (pnpm -r build).");
for (const name of SHOWROOM_APPS) {
  const from = join(root, "apps", name, "dist");
  if (!existsSync(join(from, "index.html"))) throw new Error(`apps/${name}/dist is missing: build the app first (pnpm -r build).`);
  const to = join(site, "showroom/apps", name);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}
console.log(`bundle-showroom-apps: ${SHOWROOM_APPS.length} apps copied into apps/web/dist/showroom/apps`);
