# Brass Rain

[Open Brass Rain](https://audiorective-showroom.vercel.app/showroom/apps/brass-rain/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Pull a suspended weight and release it. Try Orbit magnet to drive further collisions. Use the Play menu to switch to Weights, Forces or Loop. Each panel explains its gesture below the stage.

Run `pnpm --filter @audiorective/brass-rain dev` and open http://127.0.0.1:5414/ after building dependencies with `pnpm --filter "@audiorective/brass-rain^..." run build`.

Build with `pnpm --filter @audiorective/brass-rain build`. Serve `dist/` directly or run `pnpm --filter @audiorective/brass-rain smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
