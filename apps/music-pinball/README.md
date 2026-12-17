# Music Pinball

On your first visit, the play guide opens automatically. Press `H` to reopen it and `Esc` to close it.

Launch a ball, use the flippers and edit the board to change the sounds triggered by collisions.

Run `pnpm --filter @audiorective/music-pinball dev` and open http://127.0.0.1:5415/ after building dependencies with `pnpm --filter "@audiorective/music-pinball^..." run build`.

Build with `pnpm --filter @audiorective/music-pinball build`. Serve `dist/` directly or run `pnpm --filter @audiorective/music-pinball smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
