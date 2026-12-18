# Sonic Kaleidoscope

[Open Sonic Kaleidoscope](https://audiorective-showroom.vercel.app/showroom/apps/sonic-kaleidoscope/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Freeze the scan, collect colored fragments and play combinations of the captured sounds.

Run `pnpm --filter @audiorective/sonic-kaleidoscope dev` and open http://127.0.0.1:5424/ after building dependencies with `pnpm --filter "@audiorective/sonic-kaleidoscope^..." run build`.

Build with `pnpm --filter @audiorective/sonic-kaleidoscope build`. Serve `dist/` directly or run `pnpm --filter @audiorective/sonic-kaleidoscope smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
