import { commands } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { wirePlugin, type Plugin } from "../src/index";
import type { Note, renderNative } from "./native/commands";
import beep from "./fixtures/beep";
import echo from "./fixtures/echo";
const native = (commands as unknown as { renderNative: typeof renderNative }).renderNative;

/** Three voices: a chord, a fourth note that takes the oldest voice, the same key struck again while it sounds, and notes in a release tail. */
const NOTES: Note[] = [
  [100, 48, 0.9],
  [131, 52, 0.7],
  [4000, 55, 0.5],
  [6001, 60, 1],
  [9000, 60, 0.6],
  [12000, 52, 0],
  [12100, 64, 0.8],
  [15000, 55, 0],
  [15001, 60, 0],
  [15500, 48, 0.4],
  [22000, 48, 0],
  [22000, 64, 0],
];
const FRAMES = 32000;

describe("the plugin's C against the page's own sound", () => {
  it.each([
    ["beep", beep, 44100],
    ["beep", beep, 48000],
    ["beep", beep, 96000],
    ["echo", echo, 44100],
    ["echo", echo, 48000],
    ["echo", echo, 96000],
  ] as const)("%s, %#", async (name, plugin, sampleRate) => {
    const context = new OfflineAudioContext(2, FRAMES, sampleRate);
    const wired = await wirePlugin(plugin as Plugin, context);
    for (const [at, note, velocity] of NOTES) {
      const when = (at - 0.01) / sampleRate; // just before the sample, so rounding cannot push it to the next one
      if (velocity) wired.keys.noteOn(note, { velocity, when });
      else wired.keys.noteOff(note, when);
    }
    await wired.settled();
    const heard = await context.startRendering();
    const all = new Float32Array(
      Uint8Array.from(atob(await native(`tests/fixtures/${name}.ts`, NOTES, FRAMES, sampleRate)), (c) => c.charCodeAt(0)).buffer,
    );
    const sides = [0, 1].map((ch) => {
      const page = heard.getChannelData(ch);
      let peak = 0;
      let apart = 0;
      for (let i = 0; i < FRAMES; i++) {
        peak = Math.max(peak, Math.abs(page[i]!));
        apart = Math.max(apart, Math.abs(page[i]! - all[ch * FRAMES + i]!));
      }
      return { peak, apart };
    });
    for (const { peak, apart } of sides) {
      expect(peak).toBeGreaterThan(0.1);
      expect(apart).toBeLessThan(1e-5); // -100 dB
    }
    wired.dispose();
  });
});
