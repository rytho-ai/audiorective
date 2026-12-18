# Tape Decay

[Open Tape Decay](https://audiorective-showroom.vercel.app/showroom/apps/tape-decay/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Play a loop, switch between amplitude and frequency decay, then compare the snapshots at the same playback position. Open Tape versions & texture to save a snapshot or compare it with the original.

Run `pnpm --filter @audiorective/tape-decay dev` and open http://127.0.0.1:5418/ after building dependencies with `pnpm --filter "@audiorective/tape-decay^..." run build`.

Build with `pnpm --filter @audiorective/tape-decay build`. Serve `dist/` directly or run `pnpm --filter @audiorective/tape-decay smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
