# App and website translations

Edit English and Traditional Chinese here. Each consumer imports only its own tables from the private `@audiorective/i18n` workspace. Keep language selection, storage and rendering in the app.

- **Website** — `web/home.ts` for the homepage, `web/console.ts` for its instrument, `web/packages.ts` for package descriptions, `web/site.ts` for navigation and gallery controls, and `web/gallery.ts` for cards. Routes and product metadata stay in `apps/web/src/data`.
- **DAW Studio and Staffroom** — add matching IDs under each app’s `zh/` and `en/` directories. Keep placeholders identical across languages. Leave the old Studio demo markers in `daw-studio/legacy.ts` intact for saved songs.
- **DJ Booth** — each feature imports its bilingual table from `dj-booth/<feature>.ts`.
- **Skiff Rack** — edit `skiff-rack/en.ts` and `skiff-rack/zh-hant.ts` together.

Run `pnpm check:i18n` at the repository root to find Chinese text in UI source. Include new bilingual apps in that check.
