export interface Demo {
  slug: string;
  title: string;
  blurb: string;
  thumb: string; // path under /public
  route: string; // internal route
  source: string; // GitHub URL
  packages: string[];
}

export const demos: Demo[] = [
  {
    slug: "piano-roll",
    title: "MIDI Piano Roll",
    blurb: "Edit MIDI notes in a piano roll. Select a range to hear it, or record a take from a MIDI keyboard.",
    thumb: "/showroom/piano-roll.svg",
    route: "/showroom/piano-roll",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/midi",
    packages: ["@audiorective/midi", "@audiorective/widgets"],
  },
  {
    slug: "waveform",
    title: "Waveform Selector",
    blurb: "Drag across a waveform to loop a range, or click to play from a point. Open your own audio file.",
    thumb: "/showroom/waveform.svg",
    route: "/showroom/waveform",
    source: "https://github.com/audiorective/audiorective/blob/main/apps/web/src/pages/showroom/waveform.astro",
    packages: ["@audiorective/widgets", "@audiorective/player"],
  },
  {
    slug: "livehouse",
    title: "Livehouse PA Simulator",
    blurb: "Move sound sources in a 3D venue. Mix the same engine through PlayCanvas, React, and Three.js interfaces.",
    thumb: "/showroom/livehouse.jpg",
    route: "/showroom/livehouse",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/livehouse",
    packages: ["@audiorective/core", "@audiorective/react", "@audiorective/playcanvas", "three"],
  },
  {
    slug: "sequencer",
    title: "Step Sequencer",
    blurb: "Click steps to build a four-track beat and change the tempo while it plays.",
    thumb: "/showroom/sequencer.jpg",
    route: "/showroom/sequencer",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/sequencer",
    packages: ["@audiorective/clock", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "pixi",
    title: "Pixi Spectrum Visualizer",
    blurb: "Drag a puck to shape a drone and watch its spectrum, drawn with PixiJS.",
    thumb: "/showroom/pixi.jpg",
    route: "/showroom/pixi",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/pixi",
    packages: ["@audiorective/core", "@audiorective/analysis", "pixi.js"],
  },
  {
    slug: "fx-chain",
    title: "FX Chain",
    blurb: "Build a pedalboard for a drum loop, reorder the effects, then render four bars to a WAV file.",
    thumb: "/showroom/fx-chain.jpg",
    route: "/showroom/fx-chain",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/fx-chain",
    packages: ["@audiorective/effects", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "analysis",
    title: "Music Analysis",
    blurb: "Find the tempo, key, chords and loudness of a song and see them on one timeline. Models run in your browser.",
    thumb: "/showroom/analysis.jpg",
    route: "/showroom/analysis",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/analysis",
    packages: ["@audiorective/analysis", "@audiorective/player", "@audiorective/core"],
  },
];
