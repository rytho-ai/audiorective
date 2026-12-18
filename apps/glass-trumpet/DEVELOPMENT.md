# Glass Trumpet development

[Back to Glass Trumpet](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Select Continuous or hold Space. Use the up and down arrows for breath and 1, 2, 3 for valves. Valve changes bend the active sample with Voice.express.

## Run locally

Run `pnpm --filter @audiorective/glass-trumpet dev` and open http://127.0.0.1:5420/ after building dependencies with `pnpm --filter "@audiorective/glass-trumpet^..." run build`.

## Build and test

Build with `pnpm --filter @audiorective/glass-trumpet build`. Serve `dist/` directly or run `pnpm --filter @audiorective/glass-trumpet smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.

The bundled samples were rendered from FluidR3. The license and credits ship in `public/samples/`.
