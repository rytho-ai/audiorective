// Simple layout (P1a): two big deck cards, one mix card (who you hear, Swap the bass, Blend over 16 bars) and Up next. Everything else sits
// behind "More controls". Files: view.ts (DOM), controller.ts (blend, bass swap, readings), wave.ts (the 112 px waveform), simple.css.
import "./simple.css";
import type { Feature } from "../../core/features";
import { controllerFor } from "./controller";
import { strings } from "@audiorective/i18n/dj-booth/simple";
import { mountSimple } from "./view";

export const feature: Feature = {
  strings,
  layouts: [{ id: "simple", label: "layout.simple", blurb: "layout.simple.blurb", order: 20, mount: mountSimple }],
  commands: (app) => {
    const sx = controllerFor(app);
    return [
      {
        id: "simple.swapBass",
        group: "mixer",
        label: "simple.cmd.swapBass",
        run: () => sx.swapBass(),
        state: () => ({ bassFrom: sx.bassOn() }),
      },
      {
        id: "simple.blend",
        group: "mixer",
        label: "simple.cmd.blend",
        run: () => sx.toggleBlend(),
        state: () => ({ blending: !!sx.blend, to: sx.blend ? (sx.blend.to === 1 ? "B" : "A") : null, barsLeft: sx.blend ? sx.barsLeft() : null }),
      },
      ...(["A", "B"] as const).map((id) => ({
        id: `simple.echo.${id}`,
        group: id,
        label: "simple.cmd.echo",
        params: { deck: id },
        run: () => sx.toggleEcho(id),
        state: () => ({ echo: sx.echoOn(id) }),
      })),
    ];
  },
  install(app) {
    controllerFor(app).start();
  },
};
