// Copy each example app's build into the site's build, so the showroom can open it at /showroom/apps/<name>/.
// Run after `pnpm -r build`: every app builds with a relative base, so it runs from that subpath.
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import catalog from "../apps/web/src/data/apps.json" with { type: "json" };
export const SHOWROOM_APPS = catalog.map((app) => app.slug);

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

// Cloudflare reads a file's name as part of an address and refuses the whole site for a bare "%" (Surge XT has "Pulse Synced 25%.wt").
// Written as %25 the file is served at the address a browser asks for.
const encoded = readdirSync(site, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.includes("%"));
for (const { parentPath, name } of encoded) renameSync(join(parentPath, name), join(parentPath, name.replaceAll("%", "%25")));
console.log(`bundle-showroom-apps: ${encoded.length} file names encoded`);
console.log(`bundle-showroom-apps: ${SHOWROOM_APPS.length} apps copied into apps/web/dist/showroom/apps`);
