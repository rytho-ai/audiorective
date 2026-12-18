# Glass Piano

[Open Glass Piano](https://audiorective-showroom.vercel.app/showroom/apps/glass-piano/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `?` to reopen it and `Esc` to close it.

Play the score or switch to free play. Use A W S E D for consecutive notes and hold Space for sustain. Buffer voices use live expression for release control. Open View to show the mechanism, change the camera or hide the hands.

Run `pnpm --filter @audiorective/glass-piano dev` and open http://127.0.0.1:5419/ after building dependencies with `pnpm --filter "@audiorective/glass-piano^..." run build`.

Build with `pnpm --filter @audiorective/glass-piano build`. Serve `dist/` directly or run `pnpm --filter @audiorective/glass-piano smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.

The bundled samples were rendered from FluidR3. The license and credits ship in `public/samples/`.
