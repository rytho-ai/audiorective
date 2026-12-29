// The page loads just its own presets and stereo processor.
import { mount } from "@audiorective/mochi-fx";

import { labels } from "./i18n";
import "./theme.css";

export function panel(url: string, plugin?: Parameters<typeof mount>[0]["plugin"]) {
  mount({
    plugin,
    kind: "color",
    url,
    labels,
    presets: [
      ["Honey Tape", 0, 0.38, 0.18, 0.54, 0.06, 0.14, 0.74],
      ["Sunset Drive", 0, 0.81, 0.15, 0.66, 0.02, 0.18, 0.93],
      ["Dusty Attic", 2, 0.78, 0.34, 0.31, 0.22, 0.49, 0.83],
      ["Sunday Vinyl", 1, 0.28, 0.22, 0.63, 0.12, 0.14, 0.79],
      ["Old Radio", 2, 0.94, 0.29, 0.16, 0.23, 0.74, 0.94],
      ["Bent Reel", 0, 0.45, 0.88, 0.57, 0.1, 0.61, 0.88],
      ["Soft Static", 1, 0.21, 0.09, 0.69, 0.49, 0.07, 0.7],
      ["Paper Sleeve", 1, 0.48, 0.39, 0.27, 0.17, 0.34, 0.85],
    ],
  });
}
