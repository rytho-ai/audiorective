# Singing Garden

[Open Singing Garden](https://audiorective-showroom.vercel.app/showroom/apps/singing-garden/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Add singers and percussion, drag them to change position and distance, and switch to night. Choose a creature under Plant and tap the grass. Open Island & weather to change the time of day.

Run `pnpm --filter @audiorective/singing-garden dev` and open http://127.0.0.1:5413/ after building dependencies with `pnpm --filter "@audiorective/singing-garden^..." run build`.

Build with `pnpm --filter @audiorective/singing-garden build`. Serve `dist/` directly or run `pnpm --filter @audiorective/singing-garden smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
