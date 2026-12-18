# Music Pinball

[Open Music Pinball](https://audiorective-showroom.vercel.app/showroom/apps/music-pinball/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Launch a ball, use the flippers and edit the board to change the sounds triggered by collisions. Mute and Undo appear when a take exists. Return the ball and choose Edit board to place parts or reset.

Run `pnpm --filter @audiorective/music-pinball dev` and open http://127.0.0.1:5415/ after building dependencies with `pnpm --filter "@audiorective/music-pinball^..." run build`.

Build with `pnpm --filter @audiorective/music-pinball build`. Serve `dist/` directly or run `pnpm --filter @audiorective/music-pinball smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
