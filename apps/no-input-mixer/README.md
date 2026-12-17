# No-Input Mixer

Start with low speaker volume. Power on, excite the feedback circuit and use Cut to break the loop. The patch lab shows the underlying circuit.

Run `pnpm --filter @audiorective/no-input-mixer dev` and open http://127.0.0.1:5417/ after [building the workspace dependencies](../sound-atlas/README.md).

Build with `pnpm --filter @audiorective/no-input-mixer build`. Serve `dist/` directly or run `pnpm --filter @audiorective/no-input-mixer smoke` to exercise it in Chromium.
