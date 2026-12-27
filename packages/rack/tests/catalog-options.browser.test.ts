import { afterEach, describe, expect, it } from "vitest";
import { AudioEngine, catalogEntry, cell, createCatalog } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { AudioOut, createRack, type Patch } from "../src";

const RATE = 48000;
// every context is closed before the page goes: Chromium can stall for good when a page is removed while its audio still runs
const open: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (open.length) await open.pop()!();
});

// the 10 V gates and 0.2-per-octave pitch of a modular rack, stated once where the type enters the catalog
const catalog = createCatalog([catalogEntry(MidiToCv, { scale: { pitch: 0.2, gate: 10 } }), AudioOut]);

const patchOf = (voices?: number): Patch => ({
  version: 1,
  modules: [
    { id: "midicv1", type: "midi-to-cv", params: voices === undefined ? {} : { voices } },
    { id: "out", type: "audio-out" },
  ],
  cables: [
    { from: "midicv1.gate", to: "out.voices" },
    { from: "midicv1.pitch", to: "out.voices" },
  ],
});

/** Renders the patch with 8 voices on the rack, `notes` struck at time 0; returns the last sample of the sum of every voice's gate plus pitch. */
async function renderSum(patch: Patch, notes: number[], gate: boolean): Promise<number> {
  const context = new OfflineAudioContext(1, RATE / 2, RATE);
  await catalog.load(context);
  const wired: Patch = { ...patch, cables: [{ from: gate ? "midicv1.gate" : "midicv1.pitch", to: "out.voices" }] };
  const rack = createRack({
    catalog,
    host: { context, destination: context.destination },
    patch: cell(wired),
    apply: () => {},
    output: "audio-out",
    voices: 8,
    fade: 0,
  });
  const midi = rack.module("midicv1", MidiToCv)!;
  for (const n of notes) midi.noteOn(n, { when: 0 });
  const buffer = await context.startRendering();
  rack.dispose();
  return buffer.getChannelData(0)[RATE / 2 - 1]!;
}

describe("catalog entries with construction options", () => {
  it("builds a MidiToCv in a rack with its scale from the catalog and its voices from the rack", async () => {
    const eight = [60, 62, 64, 65, 67, 69, 71, 72];
    expect(await renderSum(patchOf(), eight, true)).toBeCloseTo(80, 3); // eight voices, a gate of 10 each
    expect(await renderSum(patchOf(), [72], false)).toBeCloseTo(0.2, 5); // C5 is one octave: 0.2, not 1
    expect(await renderSum(patchOf(), [48], false)).toBeCloseTo(-0.2, 5);
  });

  it("states the voices as a param of the patch: eight notes in one live voice play as one", async () => {
    const eight = [60, 62, 64, 65, 67, 69, 71, 72];
    expect(await renderSum(patchOf(1), eight, true)).toBeCloseTo(10, 3);
    expect(await renderSum(patchOf(3), eight, true)).toBeCloseTo(30, 3);
  });

  it("switches the voices of a playing rack live, through a param verb or a knob", async () => {
    const context = new AudioContext();
    await catalog.load(context);
    const engine = new AudioEngine(context);
    const patch = cell<Patch>(patchOf());
    const rack = createRack({ engine, catalog, patch, voices: 8, fade: 0.01 });
    open.push(() => {
      rack.dispose();
      engine.dispose();
      return context.close();
    });
    const midi = rack.module("midicv1", MidiToCv)!;
    expect(midi.voices).toBe(8);
    expect(midi.activeVoices).toBe(8);
    for (const n of [60, 62, 64, 65, 67, 69, 71, 72]) midi.noteOn(n);
    expect(midi.voiceNotes.value.filter((n) => n >= 0)).toHaveLength(8);
    expect(rack.setParam("midicv1.voices", 1)).toEqual({ ok: true });
    expect(midi.activeVoices).toBe(1);
    expect(midi.voiceNotes.value.filter((n) => n >= 0)).toHaveLength(1);
    midi.params.voices.value = 5; // a knob moved on the module is written back into the patch like any other
    expect(midi.activeVoices).toBe(5);
    expect(patch.value.modules[0]!.params!.voices).toBe(5);
    expect(rack.setParam("midicv1.voices", 17)).toMatchObject({ ok: false, reason: "range" });
  });

  it("builds from the catalog with the given params laid over the entry's", async () => {
    const context = new OfflineAudioContext(1, 128, RATE);
    const withDefaults = createCatalog([catalogEntry(MidiToCv, { params: { glide: 0.5, bend: 7 }, scale: { gate: 2 } })]);
    await withDefaults.load(context);
    const m = withDefaults.create("midi-to-cv", context, { voices: 2, params: { bend: 3 } }) as MidiToCv;
    expect(m.params.glide.value).toBe(0.5);
    expect(m.params.bend.value).toBe(3);
    expect(m.voices).toBe(2);
    expect(() => withDefaults.create("nope", context)).toThrow('Catalog.create: there is no module type "nope"; the types are: midi-to-cv');
  });
});
