// The page loads just its own presets and stereo processor.
import { mount } from "@audiorective/mochi-fx";

import { labels } from "./i18n";
import "./theme.css";
import { addCurves } from "./curves";

export function panel(url: string, plugin?: Parameters<typeof mount>[0]["plugin"]) {
  const instrument = mount({
    plugin,
    kind: "play",
    url,
    labels,
    presets: [
      ["Elastic Pop", 1, 0.81, 0.17, 0.28, 0.94, 0.1, 1],
      ["Small Steps", 0, 0.56, 0.06, 0.09, 0.75, 0.4, 0.92],
      ["Moon Walk", 2, 0.93, 0.74, 0.68, 0.64, 0.57, 0.9],
      ["Soft Focus", 1, 0.77, 0.67, 0.76, 0.16, 0.42, 0.95],
      ["Quick Cut", 0, 0.94, 0.02, 0.15, 1, 0, 1],
      ["Glass Echo", 1, 0.71, 0.28, 0.34, 0.9, 0.86, 0.77],
      ["Deep Freeze", 2, 0.98, 0.48, 0.11, 0.34, 0.18, 1],
      ["Slow Bounce", 2, 0.72, 0.95, 0.92, 0.67, 0.45, 0.86],
    ],
  });
  addCurves(instrument);
}
