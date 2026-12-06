import { afterEach, describe, expect, test } from "vitest";
import type { SoundFactory } from "@audiorective/core";
import { Project, Workspace, renderStems } from "../src";
import { mcpTools } from "../src/mcp";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const click: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 1000 });
  const gain = new GainNode(context, { gain: 0.5 });
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.02 };
};

async function open(setup: (project: Project) => void, instruments?: (id: string) => boolean) {
  const project = new Project({ bpm: 120 });
  setup(project);
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, {
    instruments: (track) => (instruments?.(track.id) ? { sound: click } : undefined),
  });
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  await workspace.sync();
  return { project, workspace };
}

const notes = [{ pitch: 60, velocity: 1, start: 0, duration: 1 }];

describe("renderStems warnings", () => {
  test("a MIDI track with no device and no instrument, and a muted track, each get one warning; a sounding MIDI track gets none", async () => {
    let playing = "";
    const { workspace } = await open(
      (project) => {
        const keys = project.addTrack("Keys", "midi");
        project.addMidiClip(keys.id, { notes, duration: 2 }, 0);
        const lead = project.addTrack("Lead", "midi");
        project.addMidiClip(lead.id, { notes, duration: 2 }, 0);
        playing = lead.id;
        const pad = project.addTrack("Pad", "audio", { muted: true });
        project.addAudioClip(pad.id, { sampleRate: RATE, channels: [new Float32Array(RATE / 2).fill(0.1)] }, 0);
      },
      (id) => id === playing,
    );
    const result = await renderStems(workspace, { tailSeconds: 0, includeMix: false });
    if (result.status !== "rendered") throw new Error("expected a render");
    expect(result.warnings).toEqual([
      'Track "Keys" has no instrument or plug-in, so its stem is silent.',
      'Track "Pad" is muted, so its stem is silent.',
    ]);
    expect(result.warningEntries.map(({ code, severity, message }, at) => [code, severity, message === result.warnings[at]])).toEqual([
      ["stem.no-instrument", "warning", true],
      ["stem.muted", "warning", true],
    ]);
    const peak = (index: number) => Math.max(...result.stems[index].audio.channels[0].map(Math.abs));
    expect(peak(0)).toBe(0);
    expect(peak(1)).toBeGreaterThan(0.01);
  });

  test("a project whose stems can all sound has an empty warnings list", async () => {
    const { workspace } = await open((project) => {
      const drums = project.addTrack("Drums", "audio");
      project.addAudioClip(drums.id, { sampleRate: RATE, channels: [new Float32Array(RATE / 2).fill(0.1)] }, 0);
    });
    const result = await renderStems(workspace, { tailSeconds: 0 });
    if (result.status !== "rendered") throw new Error("expected a render");
    expect(result.warnings).toEqual([]);
    expect(result.warningEntries).toEqual([]);
  });

  test("listen carries the render's dry-insert warning as a coded entry next to its sentence", async () => {
    const { workspace } = await open((project) => {
      const track = project.addTrack("Drums", "audio");
      project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(RATE).fill(0.1)] }, 0);
      project.setTrackEffects(track.id, [{ id: "c", type: "custom", effect: "test.missing", enabled: true, wet: 1, parameters: [] }]);
    });
    const tool = mcpTools(workspace).find((candidate) => candidate.name === "listen")!;
    const body = JSON.parse((await tool.call({ range: { startSeconds: 0, endSeconds: 0.5 } })).content);
    expect(body.status).toBe("rendered");
    expect(body.warnings).toEqual(['Track "Drums" insert "c": effect "test.missing" has no definition in this Workspace.']);
    expect(body.warningEntries).toEqual([{ code: "effect.insert-dry", severity: "warning", message: body.warnings[0] }]);
  });

  test("export_stems repeats the warnings in its result", async () => {
    const { workspace } = await open((project) => {
      const keys = project.addTrack("Keys", "midi");
      project.addMidiClip(keys.id, { notes, duration: 2 }, 0);
    });
    const saved: string[] = [];
    const tool = mcpTools(workspace, { save: (_bytes, name) => void saved.push(name) }).find((candidate) => candidate.name === "export_stems")!;
    const body = JSON.parse((await tool.call({ name: "song", tailSeconds: 0 })).content);
    expect(body.status).toBe("saved");
    expect(body.warnings).toEqual(['Track "Keys" has no instrument or plug-in, so its stem is silent.']);
    expect(body.warningEntries).toEqual([
      { code: "stem.no-instrument", severity: "warning", message: 'Track "Keys" has no instrument or plug-in, so its stem is silent.' },
    ]);
    expect(saved).toEqual(["song-Keys.wav", "song-mix.wav"]);
  });

  test("onProgress rises from 0 toward 1 across stems and the mix, ends at 1 and never runs backward", async () => {
    const { workspace } = await open((project) => {
      for (const name of ["A", "B"]) {
        const track = project.addTrack(name, "audio");
        project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(RATE * 2).fill(0.1)] }, 0);
      }
    });
    const seen: number[] = [];
    const result = await renderStems(workspace, { tailSeconds: 0, onProgress: (fraction) => seen.push(fraction) });
    expect(result.status).toBe("rendered");
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.at(-1)).toBe(1);
    for (let index = 1; index < seen.length; index++) expect(seen[index]).toBeGreaterThanOrEqual(seen[index - 1]);
    expect(seen.every((fraction) => fraction >= 0 && fraction <= 1)).toBe(true);
    // Three renders (two stems and the mix): a third of the work is done by the time the second render starts.
    expect(seen.some((fraction) => fraction > 0.3 && fraction < 0.7)).toBe(true);
  });

  test("an aborted render reports no 1", async () => {
    const { workspace } = await open((project) => {
      const track = project.addTrack("A", "audio");
      project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(RATE * 2).fill(0.1)] }, 0);
    });
    const controller = new AbortController();
    const seen: number[] = [];
    const render = renderStems(workspace, {
      tailSeconds: 0,
      signal: controller.signal,
      onProgress: (fraction) => {
        seen.push(fraction);
        controller.abort();
      },
    });
    await expect(render).rejects.toMatchObject({ name: "AbortError" });
    expect(seen).not.toContain(1);
  });
});
