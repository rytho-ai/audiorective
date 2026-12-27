/** The pianist of the page, without a browser: the same body file, the same posing code, the same player. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Human } from "@audiorective/glass-kit/human";
import { createPianist, LOOK } from "../src/pianist.js";
import { createPlayer, END } from "../src/player.js";

const body = readFileSync(fileURLToPath(new URL("../../glass-kit/assets/man.bin", import.meta.url)));

export function load() {
  const pianist = createPianist(new Human(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength), { url: "", look: LOOK }));
  return { pianist, player: createPlayer(pianist) };
}

/** Draws the instant `seconds` of the piece on its own, as `window.people.at` does. */
export function at(player, seconds, bpm = 88) {
  const t = Math.max(0, Math.min(END, (seconds * bpm) / 30));
  return player.pose({ t, dt: 0, bpm, life: (t * 30) / bpm });
}
