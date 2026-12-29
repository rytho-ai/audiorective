// What the app has and the plugin's window does not: a MIDI keyboard and a guide; its language is in i18n. In a DAW the DAW has the keyboard.
import { MidiKeyboard } from "@audiorective/midi/web";
import { helpMenu } from "./controls";
import { firstPlay } from "../../first-play";

/** What the hands have done, set by the page. */
export type Did = Record<"note" | "place" | "shake", boolean>;
export interface Page {
  noteOn(note: number, velocity: number): void;
  noteOff(note: number): void;
  say(text: string): void;
  /** The rabbit's body in the window. */
  body(): DOMRect;
  did: Did;
}

export function asApp({ noteOn, noteOff, say, body, did }: Page) {
  const more = document.getElementById("more")!;
  if ("requestMIDIAccess" in navigator) more.append(midiButton({ noteOn, noteOff }, say));
  const step = (what: keyof Did) => ({ enter: () => void (did[what] = false), done: () => did[what] });
  const touch = matchMedia("(pointer: coarse)").matches;
  const guide = firstPlay("mochi", "#ff9e8a", [
    {
      target: "#keys",
      title: "Make it sing",
      hint: touch ? "Hold a key. Two or three make a chord." : "Hold a key. The row from A to L on your keyboard plays too.",
      ...step("note"),
    },
    {
      target: body,
      title: "Find a place in the sound",
      hint: "Drag round its belly. The lit marks are the part it sings; nearer the middle it takes from everywhere.",
      ...step("place"),
    },
    { target: "#shake", title: "Shake out a new flavour", hint: "Tap Shake, or grab a paw and shake. Then hold a key again.", ...step("shake") },
  ]);
  const help = document.querySelector<HTMLButtonElement>(".first-play .fp-open")!;
  helpMenu(help, "synth", guide.start);
  more.append(help);
}

function midiButton(to: Pick<Page, "noteOn" | "noteOff">, say: Page["say"]) {
  const button = document.createElement("button");
  button.id = "midi";
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M9 5v14m6-14v14M7.6 6v6h2.8V6m3.2 0v6h2.8V6"/></svg>`;
  let keyboard: MidiKeyboard | undefined;
  const show = (n?: number) => {
    button.setAttribute("aria-pressed", String(n !== undefined));
    button.title = n === undefined ? "Play with a MIDI keyboard" : n ? "MIDI keyboard on" : "MIDI on, no keyboard yet";
    button.setAttribute("aria-label", button.title);
  };
  show();
  button.onclick = async () => {
    if (keyboard) {
      keyboard.dispose();
      keyboard = undefined;
      return show();
    }
    try {
      // The page's own play and stop take no time, so the context that MidiKeyboard reads the time from is an idle one.
      keyboard = await MidiKeyboard.open(new OfflineAudioContext(1, 1, 48000), {
        instrument: { noteOn: (note, { velocity = 1 } = {}) => to.noteOn(note, velocity), noteOff: (note) => to.noteOff(note) },
      });
    } catch {
      return say("The browser keeps MIDI to itself");
    }
    const own = keyboard;
    own.inputs.subscribe((list) => own === keyboard && show(list.length), { immediate: true });
    say(own.inputs.value.length ? "Your keyboard is in. Play!" : "Now plug in a MIDI keyboard");
  };
  return button;
}
