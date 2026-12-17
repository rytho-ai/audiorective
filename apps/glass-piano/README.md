# Glass Piano

Play the score or switch to free play. Use A W S E D for consecutive notes and hold Space for sustain. Buffer voices use live expression for release control.

Run `pnpm --filter @audiorective/glass-piano dev` and open http://127.0.0.1:5419/ after [building the workspace dependencies](../sound-atlas/README.md).

Build with `pnpm --filter @audiorective/glass-piano build`. Serve `dist/` directly or run `pnpm --filter @audiorective/glass-piano smoke` to exercise it in Chromium.

The bundled samples were rendered from FluidR3. The license and credits ship in `public/samples/`.
