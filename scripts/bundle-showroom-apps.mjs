// Copy each example app's build into the site's build, so the showroom can open it at /showroom/apps/<name>/.
// Run after `pnpm -r build`: every app builds with a relative base, so it runs from that subpath.
import { appendFileSync, cpSync, existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";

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

// Cloudflare takes no file with a bare "%" in its name and then refuses the whole site (Surge XT has "Pulse Synced 25%.wt").
// Such a file is stored with "%25" in its name, and a redirect leads there from the address a browser asks for.
const address = (file) => `/${relative(site, file).split(sep).map(encodeURIComponent).join("/")}`;
const redirects = readdirSync(site, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.includes("%"))
  .map(({ parentPath, name }) => {
    const [asked, stored] = [join(parentPath, name), join(parentPath, name.replaceAll("%", "%25"))];
    renameSync(asked, stored);
    return `${address(asked)} ${address(stored)} 302\n`;
  });
if (redirects.length) appendFileSync(join(site, "_redirects"), redirects.join(""));
console.log(`bundle-showroom-apps: ${redirects.length} files with a percent sign redirected`);
console.log(`bundle-showroom-apps: ${SHOWROOM_APPS.length} apps copied into apps/web/dist/showroom/apps`);
