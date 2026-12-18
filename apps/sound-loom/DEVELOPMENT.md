# Sound Loom development

[Back to Sound Loom](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Drop a song, use Space for playback and hold either arrow to scratch faster. Change yarn and needle, then replay the take or save the WAV and cloth. Open Take & textile to replay or export. Change the needle with the menu or Q, W, E, R and T.

## Run locally

Run `pnpm --filter @audiorective/sound-loom dev` and open http://127.0.0.1:5422/ after building dependencies with `pnpm --filter "@audiorective/sound-loom^..." run build`.

## Build and test

Build with `pnpm --filter @audiorective/sound-loom build`. Serve `dist/` directly or run `pnpm --filter @audiorective/sound-loom smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
