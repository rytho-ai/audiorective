// Dev-only (?probe): exposes the engine and the shell for the browser checks. Not part of the game.
import type { GameEngine } from "./engine/engine";
import type { Shell } from "./shell";

export async function installProbe(engine: GameEngine, shell: Shell) {
  (window as unknown as { __rg: unknown }).__rg = { engine, shell };
}
