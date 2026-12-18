# Light Table

[Open Light Table](https://audiorective-showroom.vercel.app/showroom/apps/light-table/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Start the table and try Play trio. Move a puck and change connections to hear the routed signal.

Run `pnpm --filter @audiorective/light-table dev` and open http://127.0.0.1:5416/ after building dependencies with `pnpm --filter "@audiorective/light-table^..." run build`.

Build with `pnpm --filter @audiorective/light-table build`. Serve `dist/` directly or run `pnpm --filter @audiorective/light-table smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
