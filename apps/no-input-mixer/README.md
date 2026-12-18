# No-Input Mixer

[Open No-Input Mixer](https://audiorective-showroom.vercel.app/showroom/apps/no-input-mixer/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Start with low speaker volume. Power on, excite the feedback circuit and use Cut to break the loop. The patch lab shows the underlying circuit.

Run `pnpm --filter @audiorective/no-input-mixer dev` and open http://127.0.0.1:5417/ after building dependencies with `pnpm --filter "@audiorective/no-input-mixer^..." run build`.

Build with `pnpm --filter @audiorective/no-input-mixer build`. Serve `dist/` directly or run `pnpm --filter @audiorective/no-input-mixer smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
