export interface Demo {
  slug: string;
  thumb: string; // path under /public, a 16:10 screenshot
  route: string; // internal route
  source: string; // GitHub URL
  packages: string[];
}

export const demos: Demo[] = [
  {
    slug: "faces",
    thumb: "/showroom/thumbs/demo-faces.jpg",
    route: "/showroom/faces",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/faces",
    packages: ["@audiorective/clock", "@audiorective/sequencer", "@audiorective/pads"],
  },
  {
    slug: "piano-roll",
    thumb: "/showroom/thumbs/demo-piano-roll.jpg",
    route: "/showroom/piano-roll",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/midi",
    packages: ["@audiorective/midi", "@audiorective/widgets"],
  },
  {
    slug: "waveform",
    thumb: "/showroom/thumbs/demo-waveform.jpg",
    route: "/showroom/waveform",
    source: "https://github.com/rytho-ai/audiorective/blob/main/apps/web/src/pages/showroom/waveform.astro",
    packages: ["@audiorective/widgets", "@audiorective/player", "@audiorective/pads"],
  },
  {
    slug: "livehouse",
    thumb: "/showroom/thumbs/demo-livehouse.jpg",
    route: "/showroom/livehouse",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/livehouse",
    packages: ["@audiorective/core", "@audiorective/react", "@audiorective/playcanvas", "three"],
  },
  {
    slug: "sequencer",
    thumb: "/showroom/thumbs/demo-sequencer.jpg",
    route: "/showroom/sequencer",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/sequencer",
    packages: ["@audiorective/clock", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "pixi",
    thumb: "/showroom/thumbs/demo-pixi.jpg",
    route: "/showroom/pixi",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/pixi",
    packages: ["@audiorective/core", "@audiorective/analysis", "pixi.js"],
  },
  {
    slug: "fx-chain",
    thumb: "/showroom/thumbs/demo-fx-chain.jpg",
    route: "/showroom/fx-chain",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/fx-chain",
    packages: ["@audiorective/effects", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "analysis",
    thumb: "/showroom/thumbs/demo-analysis.jpg",
    route: "/showroom/analysis",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/analysis",
    packages: ["@audiorective/analysis", "@audiorective/player", "@audiorective/core"],
  },
  {
    slug: "launcher",
    thumb: "/showroom/thumbs/demo-launcher.jpg",
    route: "/showroom/launcher",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/launcher",
    packages: ["@audiorective/launcher", "@audiorective/clock", "@audiorective/sequencer", "@audiorective/core"],
  },
];

/** Display order on the Examples page. */
export const demoOrder = ["faces", "piano-roll", "waveform", "sequencer", "launcher", "fx-chain", "analysis", "pixi", "livehouse"];
