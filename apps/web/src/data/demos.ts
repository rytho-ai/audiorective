export interface Demo {
  slug: string;
  title: string;
  blurb: string;
  thumb: string; // path under /public, a 16:10 screenshot
  route: string; // internal route
  source: string; // GitHub URL
  packages: string[];
}

export const demos: Demo[] = [
  {
    slug: "piano-roll",
    title: "MIDI Piano Roll",
    blurb: "Play an on-screen or computer keyboard and record into a looping piano roll; sounding notes light up.",
    thumb: "/showroom/thumbs/demo-piano-roll.jpg",
    route: "/showroom/piano-roll",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/midi",
    packages: ["@audiorective/midi", "@audiorective/widgets"],
  },
  {
    slug: "waveform",
    title: "Chop Sampler",
    blurb: "Chop a drum loop into eight slices and play them from pads or the 1–8 keys.",
    thumb: "/showroom/thumbs/demo-waveform.jpg",
    route: "/showroom/waveform",
    source: "https://github.com/rytho-ai/audiorective/blob/main/apps/web/src/pages/showroom/waveform.astro",
    packages: ["@audiorective/widgets", "@audiorective/player", "@audiorective/pads"],
  },
  {
    slug: "livehouse",
    title: "Livehouse PA Simulator",
    blurb: "Move sound sources in a 3D venue. Mix the same engine through PlayCanvas, React, and Three.js interfaces.",
    thumb: "/showroom/thumbs/demo-livehouse.jpg",
    route: "/showroom/livehouse",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/livehouse",
    packages: ["@audiorective/core", "@audiorective/react", "@audiorective/playcanvas", "three"],
  },
  {
    slug: "sequencer",
    title: "Step Sequencer",
    blurb: "Click steps to build a four-track beat and change the tempo while it plays.",
    thumb: "/showroom/thumbs/demo-sequencer.jpg",
    route: "/showroom/sequencer",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/sequencer",
    packages: ["@audiorective/clock", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "pixi",
    title: "XY Synth",
    blurb: "An XY synth: each finger plays a note of a scale over a live spectrum drawn with PixiJS.",
    thumb: "/showroom/thumbs/demo-pixi.jpg",
    route: "/showroom/pixi",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/pixi",
    packages: ["@audiorective/core", "@audiorective/analysis", "pixi.js"],
  },
  {
    slug: "fx-chain",
    title: "FX Pedalboard",
    blurb: "Build a pedalboard for a drum loop, reorder the effects, then render four bars to a WAV file.",
    thumb: "/showroom/thumbs/demo-fx-chain.jpg",
    route: "/showroom/fx-chain",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/fx-chain",
    packages: ["@audiorective/effects", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "analysis",
    title: "Music Analysis",
    blurb: "Press play and follow the song: chord, beat, melody, loudness and a spectrogram, analysed in your browser.",
    thumb: "/showroom/thumbs/demo-analysis.jpg",
    route: "/showroom/analysis",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/analysis",
    packages: ["@audiorective/analysis", "@audiorective/player", "@audiorective/core"],
  },
  {
    slug: "launcher",
    title: "Clip Launcher",
    blurb: "Launch drum, bass and chord loops on the next bar, or switch a whole row with a scene.",
    thumb: "/showroom/thumbs/demo-launcher.jpg",
    route: "/showroom/launcher",
    source: "https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/launcher",
    packages: ["@audiorective/launcher", "@audiorective/clock", "@audiorective/sequencer", "@audiorective/core"],
  },
];

/** Display order on the Examples page. */
export const demoOrder = ["piano-roll", "waveform", "sequencer", "launcher", "fx-chain", "analysis", "pixi", "livehouse"];
