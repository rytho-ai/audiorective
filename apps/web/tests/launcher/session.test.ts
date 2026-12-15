import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ClipEvent } from "@audiorective/launcher";
import { LauncherSession } from "../../src/demos/launcher/session";
import { BASS_CLIPS, CHORD_CLIPS, DRUM_CLIPS, SCENE_NAMES, STEPS, TRACK_KEYS } from "../../src/demos/launcher/audio/clips";

/** 240 BPM makes a bar one second, so waiting for a boundary stays short. */
const BPM = 240;
const BAR_SECONDS = 1;

/** Distance of a beat position from the nearest bar line (4/4). */
const offBar = (beat: number) => Math.abs(beat - 4 * Math.round(beat / 4));

let context: AudioContext;
let session: LauncherSession;

beforeEach(async () => {
  context = new AudioContext();
  await context.resume();
  session = new LauncherSession({ context, bpm: BPM });
});
afterEach(() => {
  session.dispose();
  void context.close();
});

/** Resolves with the next event of `type` on the launcher, or rejects after `ms`. */
function next(type: "started" | "ended", ms = 2500): Promise<ClipEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${type} event within ${ms} ms`)), ms);
    const listener = (event: ClipEvent) => {
      clearTimeout(timer);
      session.launcher.removeEventListener(type, listener);
      resolve(event);
    };
    session.launcher.addEventListener(type, listener);
  });
}

describe("clip data", () => {
  test("three tracks of four clips, one scene per row", () => {
    expect(session.tracks.map((t) => t.name)).toEqual([...TRACK_KEYS]);
    for (const track of session.tracks) expect(track.clips).toHaveLength(4);
    expect(session.launcher.scenes.map((s) => s.name)).toEqual([...SCENE_NAMES]);
    expect([DRUM_CLIPS.length, BASS_CLIPS.length, CHORD_CLIPS.length]).toEqual([4, 4, 4]);
  });

  test("every clip loops one bar of sixteen steps", () => {
    for (const track of session.tracks)
      for (const clip of track.clips) {
        const options = clip!.options.value;
        expect(options.loop).toBe(true);
        expect(options.length).toBe("1m");
      }
    expect(STEPS).toBe(16);
  });
});

describe("launching", () => {
  test("a launch while stopped waits, then starts exactly with the transport", async () => {
    session.launchClip(0, 1);
    expect(session.clock.state.value).toBe("playing");
    expect(session.state(0, 1)).toBe("queued");
    const started = await next("started");
    expect(started.clip).toBe(session.clip(0, 1));
    expect(session.state(0, 1)).toBe("playing");
  });

  test("a launch while playing is queued for a bar line, not played at once", async () => {
    session.launchClip(0, 0);
    await next("started");
    await new Promise((r) => setTimeout(r, 300)); // inside the bar
    session.launchClip(1, 2);
    const waiting = session.tracks[1]!.queued.value!;
    expect(session.state(1, 2)).toBe("queued");
    expect(waiting.clip).toBe(session.clip(1, 2));
    expect(offBar(waiting.beat!)).toBeLessThan(1e-6); // a multiple of one 4/4 bar
    expect(waiting.beat!).toBeGreaterThan(session.clock.beat);
    expect(waiting.when! - context.currentTime).toBeLessThanOrEqual(BAR_SECONDS + 0.05);
    const started = await next("started");
    expect(started.clip).toBe(session.clip(1, 2));
    // the audio time it started at is the bar line, as the transport's own beat map sees it
    expect(offBar(session.clock.timeline.timeToBeat(started.when!))).toBeLessThan(1e-3);
    expect(session.state(1, 2)).toBe("playing");
  });
});

describe("scenes", () => {
  test("a scene queues its own row on one shared bar line", async () => {
    session.launchClip(0, 0);
    await next("started");
    session.launchScene(2);
    const waiting = session.waiting;
    expect(waiting.map((w) => w.clip)).toEqual([2, 2, 2].map((slot, track) => session.clip(track, slot)));
    expect(new Set(waiting.map((w) => w.beat)).size).toBe(1);
    expect(offBar(waiting[0]!.beat!)).toBeLessThan(1e-6);
    for (let track = 0; track < 3; track++) expect(session.state(track, 2)).toBe("queued");
    await next("started");
    await new Promise((r) => setTimeout(r, 120));
    expect(session.launcher.playing.value.map((c) => c.index)).toEqual([2, 2, 2]);
    expect(session.playingCount).toBe(3);
  });

  test("Play on a stopped transport launches scene one, and Stop then Play brings back what ran", async () => {
    session.toggle();
    expect(session.waiting.map((w) => w.clip!.index)).toEqual([0, 0, 0]);
    await next("started");
    await new Promise((r) => setTimeout(r, 120));
    session.launchClip(0, 3);
    session.toggle(); // stop
    expect(session.running).toBe(false);
    expect(session.playingCount).toBe(0);
    session.toggle(); // play again
    expect(session.waiting.map((w) => w.clip!.index)).toEqual([0, 0, 0]);
  });
});

describe("stopping a track", () => {
  test("Stop is queued on the bar, shows as stopping, then the track is silent", async () => {
    session.launchScene(0);
    await next("started");
    await new Promise((r) => setTimeout(r, 120));
    session.stopTrack(1);
    expect(session.state(1, 0)).toBe("stopping");
    expect(session.tracks[1]!.queued.value!.clip).toBeNull();
    expect(session.state(0, 0)).toBe("playing"); // the others keep going
    await next("ended");
    await new Promise((r) => setTimeout(r, 120));
    expect(session.state(1, 0)).toBe("idle");
    expect(session.playingCount).toBe(2);
  });
});

describe("readouts", () => {
  test("position follows the transport and progress follows the playing clip", async () => {
    expect(session.position()).toBeNull();
    session.launchClip(0, 0);
    await next("started");
    await new Promise((r) => setTimeout(r, 400));
    const at = session.position()!;
    expect(at.bar).toBeGreaterThanOrEqual(1);
    expect(at.beat).toBeGreaterThanOrEqual(1);
    expect(at.beat).toBeLessThanOrEqual(4);
    const progress = session.progress(0, 0)!;
    expect(progress).toBeGreaterThan(0);
    expect(progress).toBeLessThan(1);
    expect(session.progress(0, 1)).toBeNull();
  });
});
