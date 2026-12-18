# Glassblower development

[Back to Glassblower](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Hold B to blow and pinch the shape. Switch to Water glasses and adjust the tuning. Cool your piece, then open Glass & session to shatter it into playable shards.

## Run locally

Run `pnpm --filter @audiorective/glassblower dev` and open http://127.0.0.1:5423/ after building dependencies with `pnpm --filter "@audiorective/glassblower^..." run build`.

## Build and test

Build with `pnpm --filter @audiorective/glassblower build`. Serve `dist/` directly or run `pnpm --filter @audiorective/glassblower smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
