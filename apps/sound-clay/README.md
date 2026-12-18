# Sound Clay

[Open Sound Clay](https://audiorective-showroom.vercel.app/showroom/apps/sound-clay/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Drag to shape the body, tap to strike, then slice and join it. Fire a shape and play it from the shelf.

Run `pnpm --filter @audiorective/sound-clay dev` and open http://127.0.0.1:5412/ after building dependencies with `pnpm --filter "@audiorective/sound-clay^..." run build`.

Build with `pnpm --filter @audiorective/sound-clay build`. Serve `dist/` directly or run `pnpm --filter @audiorective/sound-clay smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
