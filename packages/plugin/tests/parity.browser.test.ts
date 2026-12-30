import { commands } from "vitest/browser";
import { describe, expect, it } from "vitest";
import { wirePlugin, type Plugin } from "../src/index";
import type { Note, renderNative } from "./native/commands";
import beep from "./fixtures/beep";
import echo from "./fixtures/echo";
import filtered from "./fixtures/filtered";
import lead from "./fixtures/lead";
import slide from "./fixtures/slide";
import shared from "./fixtures/shared";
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
/** One voice: glides, a trill over a held key, both wheels, the pedal. */
const PLAYED: Note[] = [
  [100, 57, 0.9],
  [3000, "wheel", 1],
  [5000, 64, 0.7],
  [7000, "mod", 1],
  [8000, 64, 0],
  [9000, 69, 0.8],
  [10000, 69, 0],
  [11000, "wheel", -1],
  [13000, "pedal", 1],
  [14000, 57, 0],
  [15000, 60, 1],
  [16000, 60, 0],
  [20000, "pedal", 0],
  [22000, "wheel", 0],
  [23000, 45, 1],
];
const FRAMES = 32000;

describe("the plugin's C against the page's own sound", () => {
  it.each([
    ["shared", shared, 44100],
    ["shared", shared, 48000],
    ["shared", shared, 96000],
    ["beep", beep, 44100],
    ["beep", beep, 48000],
    ["beep", beep, 96000],
    ["echo", echo, 44100],
    ["echo", echo, 48000],
    ["echo", echo, 96000],
    ["filtered", filtered, 44100],
    ["filtered", filtered, 48000],
    ["filtered", filtered, 96000],
    ["lead", lead, 44100],
    ["lead", lead, 48000],
    ["slide", slide, 48000],
  ] as const)("%s, %#", async (name, plugin, sampleRate) => {
    const context = new OfflineAudioContext(2, FRAMES, sampleRate);
    const wired = await wirePlugin(plugin as Plugin, context);
    for (const [at, note, velocity] of name === "lead" || name === "slide" ? PLAYED : NOTES) {
      const when = (at - 0.01) / sampleRate; // just before the sample, so rounding cannot push it to the next one
      if (note === "wheel") {
        const x = Math.round(velocity * 8191) + 8192;
        wired.keys.scheduleMidi(Uint8Array.of(0xe0, x & 127, x >> 7), when);
      } else if (typeof note === "string") wired.keys.scheduleMidi(Uint8Array.of(0xb0, note === "mod" ? 1 : 64, velocity * 127), when);
      else if (velocity) wired.keys.noteOn(note, { velocity, when });
      else wired.keys.noteOff(note, when);
    }
    await wired.settled();
    const heard = await context.startRendering();
    const all = new Float32Array(
      Uint8Array.from(
        atob(await native(`tests/fixtures/${name}.ts`, name === "lead" || name === "slide" ? PLAYED : NOTES, FRAMES, sampleRate)),
        (c) => c.charCodeAt(0),
      ).buffer,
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
      // -100 dB; a glide may turn round one sample apart (keys.browser.test.ts), which shifts the phase of all that follows
      expect(apart).toBeLessThan((name === "slide" ? 0.03 : 1e-5) * Math.max(1, peak));
    }
    wired.dispose();
  });
});
