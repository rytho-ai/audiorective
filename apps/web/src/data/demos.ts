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
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/midi",
    packages: ["@audiorective/midi", "@audiorective/widgets"],
  },
  {
    slug: "waveform",
    title: "Chop Sampler",
    blurb: "Chop a drum loop into eight slices and play them from pads or the 1–8 keys.",
    thumb: "/showroom/thumbs/demo-waveform.jpg",
    route: "/showroom/waveform",
    source: "https://github.com/audiorective/audiorective/blob/main/apps/web/src/pages/showroom/waveform.astro",
    packages: ["@audiorective/widgets", "@audiorective/player", "@audiorective/pads"],
  },
  {
    slug: "livehouse",
    title: "Livehouse PA Simulator",
    blurb: "Move sound sources in a 3D venue. Mix the same engine through PlayCanvas, React, and Three.js interfaces.",
    thumb: "/showroom/thumbs/demo-livehouse.jpg",
    route: "/showroom/livehouse",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/livehouse",
    packages: ["@audiorective/core", "@audiorective/react", "@audiorective/playcanvas", "three"],
  },
  {
    slug: "sequencer",
    title: "Step Sequencer",
    blurb: "Click steps to build a four-track beat and change the tempo while it plays.",
    thumb: "/showroom/thumbs/demo-sequencer.jpg",
    route: "/showroom/sequencer",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/sequencer",
    packages: ["@audiorective/clock", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "pixi",
    title: "XY Synth",
    blurb: "An XY synth: each finger plays a note of a scale over a live spectrum drawn with PixiJS.",
    thumb: "/showroom/thumbs/demo-pixi.jpg",
    route: "/showroom/pixi",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/pixi",
    packages: ["@audiorective/core", "@audiorective/analysis", "pixi.js"],
  },
  {
    slug: "fx-chain",
    title: "FX Pedalboard",
    blurb: "Build a pedalboard for a drum loop, reorder the effects, then render four bars to a WAV file.",
    thumb: "/showroom/thumbs/demo-fx-chain.jpg",
    route: "/showroom/fx-chain",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/fx-chain",
    packages: ["@audiorective/effects", "@audiorective/core", "@audiorective/react"],
  },
  {
    slug: "analysis",
    title: "Music Analysis",
    blurb: "Press play and follow the song: chord, beat, melody, loudness and a spectrogram, analysed in your browser.",
    thumb: "/showroom/thumbs/demo-analysis.jpg",
    route: "/showroom/analysis",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/analysis",
    packages: ["@audiorective/analysis", "@audiorective/player", "@audiorective/core"],
  },
  {
    slug: "launcher",
    title: "Clip Launcher",
    blurb: "Launch drum, bass and chord loops on the next bar, or switch a whole row with a scene.",
    thumb: "/showroom/thumbs/demo-launcher.jpg",
    route: "/showroom/launcher",
    source: "https://github.com/audiorective/audiorective/tree/main/apps/web/src/demos/launcher",
    packages: ["@audiorective/launcher", "@audiorective/clock", "@audiorective/sequencer", "@audiorective/core"],
  },
];

/** The order the showroom lists the small demos in. */
export const demoOrder = ["piano-roll", "waveform", "sequencer", "launcher", "fx-chain", "analysis", "pixi", "livehouse"];

export interface App {
  slug: string;
  title: string;
  blurb: string;
  packages: string[];
  /** Query the showroom opens the app with, so it starts on something playable (DAW Studio: its demo song). */
  query?: string;
}

/** Complete apps from the repository's apps/ folder; each build is served at /showroom/apps/<slug>/ (scripts/bundle-showroom-apps.mjs). */
export const apps: App[] = [
  {
    slug: "daw-studio",
    title: "DAW Studio",
    blurb: "Arrangement, clip launcher, recording, rack and plug-in inserts, automation.",
    packages: ["daw", "launcher", "recorder", "rack", "host"],
    query: "?project=demo",
  },
  {
    slug: "dj-booth",
    title: "DJ Booth",
    blurb: "Two decks with beat and key analysis, isolator EQ, crossfader and headphone cue.",
    packages: ["player", "analysis", "effects"],
  },
  {
    slug: "slab-sampler",
    title: "Slab Sampler",
    blurb: "A hand-held performance sampler: pads, patterns, sidechain and skip-back capture.",
    packages: ["pads", "clock", "recorder"],
  },
  {
    slug: "skiff-rack",
    title: "Skiff Rack",
    blurb: "A modular synth: patch modules with cables while a sequencer plays.",
    packages: ["rack", "synth", "clock"],
  },
  {
    slug: "guitar-studio",
    title: "Guitar Studio",
    blurb: "Plug in and play through pedals, an amp, a cabinet and a tuner.",
    packages: ["recorder", "effects", "analysis"],
  },
  {
    slug: "draw-synth",
    title: "Draw Synth",
    blurb: "Draw one cycle of a wave and hear it played from a step ring.",
    packages: ["synth", "midi", "clock"],
  },
  {
    slug: "auto-pitch",
    title: "Auto Pitch",
    blurb: "Sing and hear your voice pulled to the nearest note.",
    packages: ["analysis", "effects", "recorder"],
  },
  {
    slug: "rhythm-game",
    title: "Rhythm Game",
    blurb: "Hit notes on a drum line, judged against what you hear.",
    packages: ["clock", "midi", "sequencer"],
  },
  {
    slug: "earshot-gallery",
    title: "Earshot Gallery",
    blurb: "Walk a night gallery where each exhibit's sound comes from where it stands.",
    packages: ["threejs", "react"],
  },
];
