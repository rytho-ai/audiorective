import type { Player } from "../play/player";
import type { RackEngine } from "../engine/rack-engine";
import { MidiCvModule } from "../engine/modules";
import { KEY_SEMITONES } from "./keys";
import { esc } from "./html";
import { t, tn } from "../i18n";

/**
 * The on-screen keyboard strip of AppEdit.dc.html, same markup and sizes: ten white keys (A S D F G H J K L ;) and seven black ones, an octave
 * stepper, a velocity stepper and a line of who is playing. A key is lit while its note sounds, from the computer keyboard, a click here or a MIDI device.
 * A click plays the key at the strip's velocity and lets go on release; dragging across keys slides from one to the next.
 */
const WHITE = ["a", "s", "d", "f", "g", "h", "j", "k", "l", ";"];
const BLACK: Array<[string, number]> = [
  ["w", 62],
  ["e", 124],
  ["t", 248],
  ["y", 310],
  ["u", 372],
  ["o", 496],
  ["p", 558],
];

export function mountKeyboardStrip(host: HTMLElement, player: Player, engine: RackEngine) {
  host.className = "kstrip";
  host.style.cssText =
    "flex: none; height: 132px; box-sizing: border-box; background: var(--ui); border-top: 1px solid var(--ui-line); display: none; align-items: center; gap: 22px; padding: 0 22px; font-size: 13px; font-weight: 600; position: relative; z-index: 6; color: var(--ui-ink);";
  host.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 8px; width: 190px;">
      <span class="cap2">${esc(t("strip.title"))}</span>
      <span id="ks-target">${esc(t("strip.plays"))}</span>
      <span class="mute" id="ks-voices">${esc(tn("strip.held", 1, { gated: 0 }))}</span>
    </div>
    <div style="display: flex; flex-direction: column; gap: 6px; align-items: center;"><span class="cap2">${esc(t("strip.octave"))}</span><div style="display: flex; gap: 6px; align-items: center;"><div class="tb" id="ks-od" role="button" tabindex="0">Z &minus;</div><span class="read" id="ks-oct">C3</span><div class="tb" id="ks-ou" role="button" tabindex="0">X +</div></div></div>
    <div id="ks-keys" style="position: relative; width: 620px; height: 100px; display: flex; background: #111; padding: 0; border-radius: 0 0 6px 6px; box-shadow: 0 6px 10px rgba(0,0,0,.35); touch-action: none; user-select: none;">${WHITE.map((k) => `<div class="key" data-k="${k}" data-semi="${KEY_SEMITONES[k]}">${k.toUpperCase()}</div>`).join("")}${BLACK.map(([k, x]) => `<div class="bk" data-k="${k}" data-semi="${KEY_SEMITONES[k]}" style="left: ${x}.0px;">${k.toUpperCase()}</div>`).join("")}</div>
    <div style="display: flex; flex-direction: column; gap: 6px;"><span class="cap2">${esc(t("strip.velocity"))}</span><div style="display: flex; gap: 6px; align-items: center;"><div class="tb" id="ks-vd" role="button" tabindex="0">C &minus;</div><span class="read" id="ks-vel">100</span><div class="tb" id="ks-vu" role="button" tabindex="0">V +</div></div></div>
    <div style="flex: 1;"></div>
    <span class="mute" style="max-width: 190px; line-height: 1.35;">${esc(t("strip.typing"))}</span>`;
  const q = <T extends HTMLElement>(id: string) => host.querySelector<T>(`#${id}`)!;
  const keys = [...host.querySelectorAll<HTMLElement>("[data-semi]")];
  const paint = () => {
    q("ks-oct").textContent = `C${player.octave}`;
    q("ks-vel").textContent = String(player.velocity);
    const held = new Set(player.held);
    for (const k of keys) k.classList.toggle("dn", held.has(player.noteOf(+k.dataset.semi!)));
    const mc = player.target();
    const n = mc ? mc.voiceCount : 0;
    const gated = mc ? [...Array(8).keys()].filter((v) => (mc.gatedMask >> v) & 1).length : 0;
    q("ks-target").textContent = mc ? t("strip.plays") : t("strip.noMidicv");
    q("ks-voices").textContent = mc ? tn("strip.held", n, { gated }) : t("strip.add");
  };
  const step = (id: string, fn: () => void) => {
    const el = q(id);
    el.addEventListener("click", fn);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fn();
      }
    });
  };
  step("ks-od", () => player.setOctave(player.octave - 1));
  step("ks-ou", () => player.setOctave(player.octave + 1));
  step("ks-vd", () => player.setVelocity(player.velocity - 10));
  step("ks-vu", () => player.setVelocity(player.velocity + 10));

  // pointer: press on a key plays it, release anywhere lets go; moving onto another key slides
  let pressed: { note: number; el: HTMLElement } | null = null;
  const at = (e: PointerEvent) => document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("#ks-keys [data-semi]") ?? null;
  const start = (el: HTMLElement) => {
    const note = player.noteOf(+el.dataset.semi!);
    if (note > 127) return;
    pressed = { note, el };
    player.press(note);
  };
  const stop = () => {
    if (pressed) player.release(pressed.note);
    pressed = null;
  };
  q("ks-keys").addEventListener("pointerdown", (e) => {
    const el = at(e);
    if (!el) return;
    e.preventDefault();
    start(el);
  });
  document.addEventListener("pointermove", (e) => {
    if (!pressed) return;
    const el = at(e);
    if (el && el !== pressed.el) {
      stop();
      start(el);
    }
  });
  document.addEventListener("pointerup", stop);
  document.addEventListener("pointercancel", stop);

  const watch = () => {
    // the voice LEDs of the first MIDI·CV drive the "voices held" line too
    const mc = player.target();
    const cell = mc instanceof MidiCvModule ? mc.held : null;
    return cell?.subscribe(paint);
  };
  let unwatch = watch();
  player.onChange(paint);
  engine.onVoices(paint);
  // the first MIDI·CV can come and go with the rack
  const relink = () => {
    unwatch?.();
    unwatch = watch();
    paint();
  };
  paint();
  return {
    show(on: boolean) {
      host.style.display = on ? "flex" : "none";
      if (on) relink();
      window.dispatchEvent(new Event("resize")); // the cables are laid out against the shorter area
    },
    relink,
  };
}
