/**
 * How the studio launches Session clips. The grid and the agent's tools both go through here, so a launch behaves the same whoever makes it:
 * the transport starts first, and every slot clip gets the person's Loop / One-shot choice.
 */
import { cell } from "@audiorective/core";
import { sessionFor } from "@audiorective/daw/project";
import type { App } from "../../app";

export type Launcher = App["ws"]["cells"]["session"]["value"];
export type Quantize = Launcher["quantize"]["value"];
export type SlotClip = NonNullable<Launcher["tracks"][string]["clips"][number]>;

/** Beats: a playhead put on a line in seconds misses it by a rounding error. */
const NEAR = 1e-6;

/** Page state that outlives the grid's DOM (a view switch re-mounts the grid). */
export const chosenQuantize = cell<Quantize>("1m");
/** 片段播放: true loops a launched clip, false plays it once and the track returns to Arrangement when it ends. */
export const clipLoop = cell(true);

export interface SlotRec {
  trackId: string;
  sceneId: string;
  phase: "waiting" | "recording";
  stop(): void;
  cancel(): void;
}
/** The slot being recorded into from the keyboard, or null. */
export const slotRec = cell<SlotRec | null>(null);

export async function ensurePlaying(app: App): Promise<void> {
  if (app.ws.transport.state.value !== "playing") {
    await app.ctx.resume();
    await app.ws.play(); // a launch made while stopped waits for play
  }
}

/** A looped slot clip can carry a region of its own, which "once" overwrites: kept here to give it back. */
const ownLoop = new WeakMap<SlotClip, SlotClip["options"]["value"]["loop"]>();

/** Apply the chosen play mode to every session clip before a launch (a playing clip keeps its loop until its next wrap). */
export function applyPlayMode(app: App): void {
  for (const track of Object.values(app.ws.cells.session.value.tracks))
    for (const clip of track.clips) {
      if (!clip) continue;
      const loop = clip.options.value.loop;
      if (!ownLoop.has(clip)) ownLoop.set(clip, loop);
      const wanted = clipLoop.value ? ownLoop.get(clip) || true : false;
      if (loop !== wanted) clip.configure({ loop: wanted });
    }
}

/** Whether the parked playhead is on a line of `quantize`, so a launch there has nothing to wait for. */
function onBoundary(app: App, quantize: Quantize): boolean {
  const beat = app.project.tempoMap.secondsToBeat(app.ws.position);
  const from = Math.max(0, beat - NEAR);
  const [, count, unit] = /^(\d+)([mn])$/.exec(quantize) ?? [];
  if (!count) return true;
  const size = 4 / Number(count);
  const line = unit === "m" ? app.ws.transport.meterMap.value.ceilToBar(from, Number(count)) : Math.ceil(from / size) * size;
  return line - beat < NEAR;
}

/**
 * Launch with the transport running. From a stop on a boundary the clips wait for the start and begin with it: a recording that goes through a
 * time-stretcher needs a moment to fill, and only a start that knows about it waits. Between boundaries the transport starts first and the clips come in on the next one.
 */
async function launchWith(app: App, quantize: Quantize | undefined, launch: () => void): Promise<void> {
  const { ws } = app;
  const start = () => {
    applyPlayMode(app);
    launch();
  };
  if (ws.transport.state.value !== "playing") {
    const now = onBoundary(app, quantize ?? chosenQuantize.value);
    if (now) {
      // An edit just made (a new scene) has its launcher clips only once it is applied. One that failed, or a plug-in that still loads, holds nobody up.
      await ws.flush({ loading: false }).catch(() => {});
      start();
    }
    await ensurePlaying(app);
    if (now) return;
  }
  start();
}

/** Launch exactly these slot clips, one per track, on one shared boundary. Other tracks are left alone, and a clip that cannot play is passed over. */
export const launchSlots = (app: App, slots: readonly { trackId: string; clipId: string }[], options?: { quantize?: Quantize }): Promise<void> =>
  launchWith(app, options?.quantize, () => {
    // looked up when it launches: an edit applied meanwhile replaces launcher clips and moves scenes
    const clips = slots.flatMap(({ trackId, clipId }) => app.ws.sessionClip(trackId, clipId) ?? []);
    if (clips.length) app.ws.cells.session.value.launchScene(clips, options);
  });

/** Launch a whole scene: tracks with an empty slot in it stop on the same boundary. A scene that is gone by then launches nothing. */
export const launchScene = (app: App, sceneId: string, options?: { quantize?: Quantize }): Promise<void> =>
  launchWith(app, options?.quantize, () => {
    const index = sessionFor(app.project).scenes.findIndex(({ id }) => id === sceneId);
    if (index >= 0) app.ws.cells.session.value.launchScene(index, options);
  });
