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
/** `[sample, note, velocity]`; velocity 0 ends the note. Or the pitch wheel (-1 to 1), the mod wheel (0 to 1), the sustain pedal (0 or 1). */
export type Note = readonly [number, number | "wheel" | "mod" | "pedal", number];
const CODE = { wheel: -1, mod: -2, pedal: -3 };

/** Left then right, as base64 of 32-bit floats. */
export async function renderNative(entry: string, notes: readonly Note[], frames: number, sampleRate: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "plugin-render-"));
  try {
    await writeFile(join(dir, "synth.h"), generateSynth(await loadPlugin(join(root, entry))));
    await writeFile(
      join(dir, "notes.txt"),
      notes.map(([at, n, v]) => `${at} ${typeof n === "string" ? CODE[n] : n} ${n === "wheel" ? Math.round(v * 8191) / 8192 : v}`).join("\n"),
    );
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
