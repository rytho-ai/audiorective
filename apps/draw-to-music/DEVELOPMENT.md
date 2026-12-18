# Draw to Music development

[Back to Draw to Music](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Switch between crayon and ink, draw a stroke, then erase part of it. The scan converts marks into notes. Open Paper & editing to move a shape or start a new sheet.

## Run locally

Run `pnpm --filter @audiorective/draw-to-music dev` and open http://127.0.0.1:5411/ after building dependencies with `pnpm --filter "@audiorective/draw-to-music^..." run build`.

## Build and test

Build with `pnpm --filter @audiorective/draw-to-music build`. Serve `dist/` directly or run `pnpm --filter @audiorective/draw-to-music smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.
