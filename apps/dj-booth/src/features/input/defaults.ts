// The default key map (Keys.dc.html): left hand plays deck A, right hand deck B, mirrored; the middle is mixer and browser. There is no
// Space binding on purpose (an accidental stop is the worst mistake on air) and the keyboard dispatcher swallows Space.
import type { KeyBinding } from "../../core/app";

const pairs: [string, string][] = [
  // number row: hot cues 1-4 of A (1-4) and of B (7-0); Shift deletes
  ...(["1", "2", "3", "4"] as const).flatMap((k, i): [string, string][] => [
    [k, `deck.A.hotcue.${i + 1}`],
    [`Shift+${k}`, `deck.A.hotcue.delete.${i + 1}`],
  ]),
  ...(["7", "8", "9", "0"] as const).flatMap((k, i): [string, string][] => [
    [k, `deck.B.hotcue.${i + 1}`],
    [`Shift+${k}`, `deck.B.hotcue.delete.${i + 1}`],
  ]),
  // top row
  ["Q", "deck.A.cue"],
  ["W", "deck.A.play"],
  ["E", "deck.A.sync"],
  ["R", "deck.A.keylock"],
  ["T", "fx.toggle"],
  ["Y", "phones.toggle"],
  ["U", "deck.B.keylock"],
  ["I", "deck.B.sync"],
  ["O", "deck.B.play"],
  ["P", "deck.B.cue"],
  // home row: nudge, tempo, load
  ["A", "deck.A.nudge.minus"],
  ["S", "deck.A.nudge.plus"],
  ["D", "deck.A.tempo.down"],
  ["F", "deck.A.tempo.up"],
  ["G", "library.loadSelected.A"],
  ["H", "library.loadSelected.B"],
  ["J", "deck.B.tempo.down"],
  ["K", "deck.B.tempo.up"],
  ["L", "deck.B.nudge.minus"],
  [";", "deck.B.nudge.plus"],
  // bottom row: loops
  ["Z", "deck.A.loop.4"],
  ["X", "deck.A.loop.half"],
  ["C", "deck.A.loop.double"],
  ["V", "deck.A.loop.exit"],
  ["N", "deck.B.loop.4"],
  ["M", "deck.B.loop.half"],
  [",", "deck.B.loop.double"],
  [".", "deck.B.loop.exit"],
  // Shift + the nudge keys: beat jump (nudge is the small move, Shift the big one); Shift + the first two loop keys: loop in / out
  ["Shift+A", "deck.A.jump.back"],
  ["Shift+S", "deck.A.jump.forward"],
  ["Shift+L", "deck.B.jump.back"],
  ["Shift+;", "deck.B.jump.forward"],
  ["Shift+Z", "deck.A.loop.in"],
  ["Shift+X", "deck.A.loop.out"],
  ["Shift+N", "deck.B.loop.in"],
  ["Shift+M", "deck.B.loop.out"],
  // the middle of the number row: record the mix
  ["5", "mix.record"],
  // arrows: crossfader and browser
  ["ArrowLeft", "xfader.nudge.left"],
  ["ArrowRight", "xfader.nudge.right"],
  ["ArrowUp", "library.browse.up"],
  ["ArrowDown", "library.browse.down"],
  // mixing coach: blend (16 bars toward the other deck) and the bass swap
  ["B", "simple.blend"],
  ["6", "simple.swapBass"],
  ["?", "ui.shortcuts"],
];

export const defaultBindings = (): KeyBinding[] => pairs.map(([key, command]) => ({ key, command }));
