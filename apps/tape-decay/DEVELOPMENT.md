# Tape Decay development

[Back to Tape Decay](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Play a loop, switch between amplitude and frequency decay, then compare the snapshots at the same playback position. Open Tape versions & texture to save a snapshot or compare it with the original.

## Run locally

Run `pnpm --filter @audiorective/tape-decay dev` and open http://127.0.0.1:5418/ after building dependencies with `pnpm --filter "@audiorective/tape-decay^..." run build`.

## Build and test

Build with `pnpm --filter @audiorective/tape-decay build`. Serve `dist/` directly or run `pnpm --filter @audiorective/tape-decay smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
