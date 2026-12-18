import { Chimes } from "./chimes";
import { BufferPlayer, Cell, Spatial, createEngine } from "@audiorective/core";
import type { ExhibitId } from "../shell";
import { AudioRecorder } from "@audiorective/recorder";
import { BirdSong, Exhibit, FountainNoise, MasterBus, PoolAcoustics } from "./processors";
import { layers, type Mix } from "../remix";
import { loadLoops } from "./stems";

/** The picked exhibit seen from the visitor: metres and degrees from the facing direction (clockwise, 0 ahead). */
export interface Readout {
  id: ExhibitId;
  distance: number;
  angle: number;
}

export const EXHIBIT_IDS = ["radio", "bird", "fountain"] as const satisfies readonly ExhibitId[];

function build() {
  const engine = createEngine((ctx, { defineGraph }) => {
    const radioDeck = new BufferPlayer(ctx, { loop: true });
    const deck = () => new BufferPlayer(ctx, { loop: true, volume: 0 });
    const chimes = new Chimes(ctx);
    const drums = deck(),
      bass = deck(),
      keys = deck(),
      voice = deck();
    const birdSong = new BirdSong(ctx);
    const fountainNoise = new FountainNoise(ctx);

    const radioStrip = new Exhibit(ctx, { volume: 0.6 });
    const birdStrip = new Exhibit(ctx, { volume: 0.8 });
    const fountainStrip = new Exhibit(ctx, { volume: 0.55 });

    // The radio is directional: a cone facing out of its speaker (local +Z).
    const radioSpatial = new Spatial(ctx, { distanceModel: "inverse", refDistance: 1, coneInnerAngle: 90, coneOuterAngle: 240, coneOuterGain: 0.2 });
    const birdSpatial = new Spatial(ctx, { distanceModel: "inverse", refDistance: 1 });
    const fountainSpatial = new Spatial(ctx, { distanceModel: "inverse", refDistance: 1 });

    const pool = new PoolAcoustics(ctx);
    const master = new MasterBus(ctx);
    const capture = new AudioRecorder(ctx, { channels: 2 }); // stereo capture of the master, for the agent's "what do I hear" tool

    defineGraph(() => [
      [chimes, pool],
      [drums, pool],
      [bass, pool],
      [keys, pool],
      [voice, pool],
      [pool, master],
      [radioDeck, radioStrip],
      [radioStrip, radioSpatial],
      [radioSpatial, master],
      [birdSong, birdStrip],
      [birdStrip, birdSpatial],
      [birdSpatial, master],
      [fountainNoise, fountainStrip],
      [fountainStrip, fountainSpatial],
      [fountainSpatial, master],
      [master, ctx.destination],
      [master, capture],
    ]);

    return {
      chimes,
      drums,
      bass,
      keys,
      voice,
      pool,
      master,
      capture,
      radioDeck,
      birdSong,
      fountainNoise,
      radioStrip,
      birdStrip,
      fountainStrip,
      radioSpatial,
      birdSpatial,
      fountainSpatial,
    };
  });

  const strips = { radio: engine.radioStrip, bird: engine.birdStrip, fountain: engine.fountainStrip };
  const spatials = { radio: engine.radioSpatial, bird: engine.birdSpatial, fountain: engine.fountainSpatial };
  const meters = {
    drums: engine.core.meter(engine.drums.output),
    bass: engine.core.meter(engine.bass.output),
    keys: engine.core.meter(engine.keys.output),
    voice: engine.core.meter(engine.voice.output),
    radio: engine.core.meter(engine.radioStrip.output),
    bird: engine.core.meter(engine.birdStrip.output),
    fountain: engine.core.meter(engine.fountainStrip.output),
  };

  /**
   * App state that outlives every view: which exhibit is picked, whether the console / scene view is mounted, the picked exhibit's
   * distance and bearing. Cells, so React reads them with `useValue` and a non-React caller (an agent tool) writes them directly.
   */
  const ui = {
    loadPercent: new Cell(0),
    selected: new Cell<ExhibitId | null>("radio"),
    consoleOn: new Cell<boolean>(true),
    inGallery: new Cell<boolean>(true),
    readout: new Cell<Readout | null>(null),
    /** where the radio is parented: the console texts follow it */
    radioOn: new Cell<"table" | "turntable">("turntable"),
  };

  let loaded: Promise<void> | null = null;
  let started = false;

  /** The decks share one clock. Changing a layer only fades its output. */
  const load = () =>
    (loaded ??= loadLoops(engine.core.context, (percent) => (ui.loadPercent.value = percent))
      .then((buffers) => {
        engine.radioDeck.buffer = buffers.radio;
        for (const key of layers) engine[key].buffer = buffers[key];
        ui.loadPercent.value = 100;
      })
      .catch((error: unknown) => {
        loaded = null;
        ui.loadPercent.value = -1;
        throw error;
      }));

  /** Either entry gesture resumes the context and starts the sources. */
  const startListening = async () => {
    await engine.core.resume();
    await load();
    if (started) return;
    started = true;
    const now = engine.core.context.currentTime;
    engine.radioDeck.start(now + 0.05);
    for (const key of layers) engine[key].start(now + 0.05);
    engine.birdSong.start();
    engine.fountainNoise.start();
  };

  return {
    ...engine,
    strips,
    spatials,
    meters,
    ui,
    setRemix(mix: Mix | null) {
      if (!mix) engine.pool.params.submerged.value = false;
      const now = engine.core.context.currentTime;
      engine.radioDeck.params.volume.setTargetAtTime(mix ? 0 : 1, now, 0.018);
      for (const key of layers) engine[key].params.volume.setTargetAtTime(mix?.[key] ? 1 : 0, now, 0.018);
    },
    load,
    startListening,
    get started() {
      return started;
    },
    setVolume(id: ExhibitId, v: number) {
      strips[id].params.volume.value = Math.min(1, Math.max(0, v));
    },
    setMuted(id: ExhibitId, muted: boolean) {
      strips[id].params.muted.value = muted;
    },
  };
}

export type GalleryEngine = ReturnType<typeof build>;

let instance: GalleryEngine | null = null;

/** One engine, one AudioContext, for the page's life: survives StrictMode, the scene view and the console unmounting. */
export function getEngine(): GalleryEngine {
  if (!instance) {
    instance = build();
    void instance.load().catch(() => {
      /* Retry on the entry gesture. */
    });
  }
  return instance;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    instance?.core.dispose();
    instance = null;
  });
}
