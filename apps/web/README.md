# Audiorective website

[Examples](https://audiorective.rytho.ai/examples/) teach a single technique. [Apps](https://audiorective.rytho.ai/apps/) are standalone projects. Keep existing `/showroom/<slug>/` and `/showroom/apps/<slug>/` launch URLs working for bookmarks and documentation.

## Publish an example

1. Create the Astro page in [src/pages/showroom](src/pages/showroom). Keep its implementation in [src/demos](src/demos).
2. Add the entry to `demos` and its slug to `demoOrder` in [demos.ts](src/data/demos.ts). Add both titles and descriptions to [gallery.ts](../i18n/web/gallery.ts). Link to the source and the relevant package guide.
3. Add a capture action to `DEMOS` in [the screenshot script](scripts/capture-showroom-thumbs.mjs). Set the thumbnail path to `/showroom/thumbs/demo-<slug>.jpg`.

## Publish an app

1. Build the independent project in `apps/<slug>/` with a relative asset base. Its build must produce `dist/index.html`.
2. Add one entry to [apps.json](src/data/apps.json). Use the workspace directory name for `slug`. Add both descriptions to [gallery.ts](../i18n/web/gallery.ts). Choose a category by what the visitor does and list the main packages so search finds the app.
3. Use `query` for optional launch settings, including the leading question mark. Set a unique numeric `featured` rank only for homepage picks. The gallery, [bundle script](../../scripts/bundle-showroom-apps.mjs) and screenshot script share this catalog.
4. The screenshot script starts the first performance with `.first-sound`. If the app opens differently, add an action to `APPS`. Check the result and commit the image with the catalog entry.
5. Follow the [app guide convention](../../evals/README.md#compare-how-agents-find-app-implementations). Under `skills/audiorective/references/apps/<slug>/`, add a relative symlink named `src` to the app’s source directory. The generator writes the skill README from the app guide. Run `pnpm gen:app-index` and `pnpm check:app-index` from the repository root. Commit the source link, generated guide and index.

Update the [repository README](../../README.md) and the app README when adding an entry. For a link from a package guide to repository source, use the full GitHub URL. A relative path such as `../apps/` resolves under `/docs/` on the website.

## Capture and verify

Run from the repository root after installing dependencies. Replace the two sample slugs with the entries you changed. Omit both to refresh every screenshot.

```sh
pnpm exec playwright install chromium
pnpm -r build
node scripts/bundle-showroom-apps.mjs
node apps/web/scripts/capture-showroom-thumbs.mjs launcher dj-booth
pnpm --filter @audiorective/web build
node scripts/bundle-showroom-apps.mjs
pnpm --filter @audiorective/web preview
```

The second site build picks up the new images and clears the output directory. Bundle the apps again before previewing. Open both galleries and check the thumbnail, launch state and source link of each changed entry. For documentation changes, run `pnpm check:doc-links` and follow the links in the rendered guide.

## Deploy the site

Run `pnpm build:site` from the repository root to build the Astro site and bundle all standalone apps into `apps/web/dist`. Preview the result with `npx wrangler@4.176.0 dev --local`.

[Deploy site](../../.github/workflows/deploy-site.yml) publishes that directory to [audiorective.rytho.ai](https://audiorective.rytho.ai/) on every push to `main`. To retry, run the workflow manually on `main`. It uses the repository secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Edit Cloudflare Workers for the Rytho account and the rytho.ai zone). The custom domain is configured in [wrangler.jsonc](../../wrangler.jsonc). The last Vercel deployment remains available for existing bookmarks. [vercel.json](../../vercel.json) disables automatic Git deployments.

[Preview site](../../.github/workflows/preview-site.yml) builds pull requests from this repository. Open the Cloudflare deployment link on the PR or the preview job summary. Each PR gets its own public `audiorective-pr-<number>` Worker on `workers.dev`. Pushing updates the same URL. Closing or merging the PR removes the Worker. Forks skip deployment.
