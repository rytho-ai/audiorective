import type { Player } from "../play/player";

/**
 * The computer keyboard as notes, in the key map of the design's keyboard strip (AppEdit.dc.html): the home row is the white keys, the row above
 * the black ones, Z and X move the octave, C and V the velocity. Keys are off while the focus is in a text field, and with Ctrl, Alt or Meta held.
 * The notes go through the player's `MidiKeyboard`, so they reach MIDI·CV the way hardware notes do and the on-screen keys light up.
 */
export const KEY_SEMITONES: Record<string, number> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
  ";": 16,
};

export function attachComputerKeys(player: Player) {
  /** key -> the note it started (the octave may change before it is released) */
  const down = new Map<string, number>();
  const typing = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]");
  const off = () => {
    for (const note of down.values()) player.release(note);
    down.clear();
  };
  const onDown = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    const k = e.key.toLowerCase();
    if (k === "z" || k === "x") {
      off();
      player.setOctave(player.octave + (k === "x" ? 1 : -1));
      return;
    }
    if (k === "c" || k === "v") {
      player.setVelocity(player.velocity + (k === "v" ? 10 : -10));
      return;
    }
    const semi = KEY_SEMITONES[k];
    if (semi === undefined || down.has(k)) return;
    const note = player.noteOf(semi);
    if (note > 127) return;
    down.set(k, note);
    player.press(note);
  };
  const onUp = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    const note = down.get(k);
    if (note === undefined) return;
    down.delete(k);
    player.release(note);
  };
  document.addEventListener("keydown", onDown);
  document.addEventListener("keyup", onUp);
  window.addEventListener("blur", off);
  return () => {
    document.removeEventListener("keydown", onDown);
    document.removeEventListener("keyup", onUp);
    window.removeEventListener("blur", off);
  };
}
