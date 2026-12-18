/** On-screen two-octave keyboard, also played from the computer keyboard (A W S E D F T G Y H U J K O L P ;). Reports pitches only. */
export type KeyboardHandlers = { noteOn(pitch: number): void; noteOff(pitch: number): void };
export type Keyboard = {
  /** Highlight keys that sound for a reason other than a press here (playback). */
  setSounding(pitches: ReadonlySet<number>): void;
  /** Which pitches the keys hold now, for tests and the readout. */
  readonly base: number;
  press(pitch: number): void;
  release(pitch: number): void;
  dispose(): void;
};

/** Computer-keyboard rows: `KeyboardEvent.code` to semitones above the keyboard's lowest C, with the letter printed on the key. */
const KEYS: Record<string, [semitone: number, label: string]> = {
  KeyA: [0, "A"],
  KeyW: [1, "W"],
  KeyS: [2, "S"],
  KeyE: [3, "E"],
  KeyD: [4, "D"],
  KeyF: [5, "F"],
  KeyT: [6, "T"],
  KeyG: [7, "G"],
  KeyY: [8, "Y"],
  KeyH: [9, "H"],
  KeyU: [10, "U"],
  KeyJ: [11, "J"],
  KeyK: [12, "K"],
  KeyO: [13, "O"],
  KeyL: [14, "L"],
  KeyP: [15, "P"],
  Semicolon: [16, ";"],
};
const BLACK = new Set([1, 3, 6, 8, 10]);
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const KEY_COUNT = 25;
const WHITE_COUNT = 15;
const MIN_OCTAVE = 1;
const MAX_OCTAVE = 5;

export function mountKeyboard(root: HTMLElement, handlers: KeyboardHandlers): Keyboard {
  const events = new AbortController();
  const { signal } = events;
  let octave = 3; // lowest key is C3 = MIDI 48
  const base = () => 12 * (octave + 1);
  const down = new Map<number, number>(); // pitch -> how many sources hold it
  const byCode = new Map<string, number>(); // computer key -> pitch it started
  let sounding: ReadonlySet<number> = new Set();

  root.innerHTML = `<div class="pk-bar">
      <span class="pk-title">Keyboard · <output data-keys="range"></output></span>
      <span class="demo-row"><button data-keys="down" type="button" aria-label="Octave down (Z)">Z ‹</button><button data-keys="up" type="button" aria-label="Octave up (X)">› X</button></span>
    </div>
    <div class="pk-well" tabindex="-1"><div class="pk-board" role="group" aria-label="Piano keyboard"></div></div>`;
  const board = root.querySelector<HTMLElement>(".pk-board")!;
  const range = root.querySelector<HTMLOutputElement>('[data-keys="range"]')!;
  const buttons: HTMLButtonElement[] = [];
  const letter = new Map<number, string>();
  for (const [semitone, label] of Object.values(KEYS)) letter.set(semitone, label);
  let whiteIndex = 0;
  for (let i = 0; i < KEY_COUNT; i++) {
    const key = document.createElement("button");
    key.type = "button";
    key.className = BLACK.has(i % 12) ? "pk-key pk-black" : "pk-key pk-white";
    if (BLACK.has(i % 12)) key.style.left = `calc(${(whiteIndex / WHITE_COUNT) * 100}% - 2.3%)`;
    else whiteIndex++;
    key.innerHTML = `<span class="pk-letter"></span><span class="pk-name"></span>`;
    key.addEventListener(
      "pointerdown",
      (event) => {
        event.preventDefault();
        key.setPointerCapture?.(event.pointerId);
        hold(base() + i);
        heldByPointer.set(event.pointerId, base() + i);
      },
      { signal },
    );
    const up = (event: PointerEvent) => {
      const pitch = heldByPointer.get(event.pointerId);
      heldByPointer.delete(event.pointerId);
      if (pitch !== undefined) free(pitch);
    };
    key.addEventListener("pointerup", up, { signal });
    key.addEventListener("pointercancel", up, { signal });
    // Enter or Space on a focused key plays a short note.
    key.addEventListener(
      "click",
      (event) => {
        if (event.detail !== 0) return;
        const pitch = base() + i;
        hold(pitch);
        setTimeout(() => free(pitch), 220);
      },
      { signal },
    );
    board.append(key);
    buttons.push(key);
  }
  const heldByPointer = new Map<number, number>();

  function hold(pitch: number) {
    const count = down.get(pitch) ?? 0;
    down.set(pitch, count + 1);
    if (count === 0) handlers.noteOn(pitch);
    paint();
  }
  function free(pitch: number) {
    const count = down.get(pitch) ?? 0;
    if (count <= 0) return;
    if (count === 1) {
      down.delete(pitch);
      handlers.noteOff(pitch);
    } else down.set(pitch, count - 1);
    paint();
  }
  function paint() {
    const low = base();
    range.textContent = `C${octave}–C${octave + 2}`;
    buttons.forEach((key, i) => {
      const pitch = low + i;
      key.dataset.down = down.has(pitch) ? "true" : "false";
      key.dataset.sounding = sounding.has(pitch) ? "true" : "false";
      key.querySelector(".pk-letter")!.textContent = letter.get(i) ?? "";
      key.querySelector(".pk-name")!.textContent = i % 12 === 0 ? `C${octave + i / 12}` : "";
      key.setAttribute("aria-label", `${NAMES[i % 12]}${octave + Math.floor(i / 12)}`);
    });
    root.querySelector<HTMLButtonElement>('[data-keys="down"]')!.disabled = octave <= MIN_OCTAVE;
    root.querySelector<HTMLButtonElement>('[data-keys="up"]')!.disabled = octave >= MAX_OCTAVE;
  }
  function shift(by: number) {
    octave = Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, octave + by));
    paint();
  }
  root.querySelector('[data-keys="down"]')!.addEventListener("click", () => shift(-1), { signal });
  root.querySelector('[data-keys="up"]')!.addEventListener("click", () => shift(1), { signal });

  const typing = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      if (event.code === "KeyZ" || event.code === "KeyX") {
        shift(event.code === "KeyZ" ? -1 : 1);
        return;
      }
      const entry = KEYS[event.code];
      if (!entry || byCode.has(event.code)) return;
      event.preventDefault();
      const pitch = base() + entry[0];
      byCode.set(event.code, pitch);
      hold(pitch);
    },
    { signal },
  );
  document.addEventListener(
    "keyup",
    (event) => {
      const pitch = byCode.get(event.code);
      if (pitch === undefined) return;
      byCode.delete(event.code);
      free(pitch);
    },
    { signal },
  );
  const releaseAll = () => {
    for (const pitch of byCode.values()) free(pitch);
    byCode.clear();
    for (const pitch of heldByPointer.values()) free(pitch);
    heldByPointer.clear();
  };
  window.addEventListener("blur", releaseAll, { signal });
  paint();

  return {
    setSounding(next) {
      if (next.size === sounding.size && [...next].every((pitch) => sounding.has(pitch))) return;
      sounding = next;
      paint();
    },
    get base() {
      return base();
    },
    press: hold,
    release: free,
    dispose() {
      if (signal.aborted) return;
      releaseAll();
      events.abort();
      root.replaceChildren();
    },
  };
}
