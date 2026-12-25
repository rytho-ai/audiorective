// What the browser tests ask Node for: the same plugin, generated as C, compiled and played.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadPlugin } from "../../src/build/index";
import { generateSynth } from "../../src/build/generate";

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** `[sample, note, velocity]`; velocity 0 ends the note. */
export type Note = readonly [number, number, number];

/** Left then right, as base64 of 32-bit floats. */
export async function renderNative(entry: string, notes: readonly Note[], frames: number, sampleRate: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "plugin-render-"));
  try {
    await writeFile(join(dir, "synth.h"), generateSynth(await loadPlugin(join(root, entry))));
    await writeFile(join(dir, "notes.txt"), notes.map((n) => n.join(" ")).join("\n"));
    const exe = join(dir, "render");
    await run("cc", [
      "-std=gnu11",
      "-O2",
      "-ffp-contract=off",
      "-w",
      `-I${dir}`,
      `-I${join(root, "native")}`,
      "-o",
      exe,
      join(root, "tests/native/render.c"),
      "-lm",
    ]);
    await run(exe, [join(dir, "notes.txt"), String(frames), String(sampleRate), join(dir, "out.f32")]);
    return (await readFile(join(dir, "out.f32"))).toString("base64");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export const nativeCommands = { renderNative: (_: unknown, ...a: Parameters<typeof renderNative>) => renderNative(...a) };
