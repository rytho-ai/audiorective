// Input (P1d): the key map (defaults, saved rebinding, key hints, Settings → Keyboard) and MIDI (`MidiInputs` plus a mapping, Learn, 14-bit,
// relative jog, soft takeover, lights, monitor, Settings → MIDI). Both only call commands: a key or a controller does what the button does.
//   defaults.ts          the canvas key map                 keymap.ts           app.keyBindings: save, rebind rules
//   keyboard.ts          the dispatcher (typing, Space)      hints.ts            key caps on data-cmd controls
//   keyboard-settings.ts Settings → Keyboard                 commands.ts         deck.<X>.fader.set, deck.<X>.jog
//   midi-controls.ts     the 17 controls and their action    midi-map.ts         sources, preset, saved mapping, type check
//   midi.ts              the controller                      midi-settings.ts    Settings → MIDI
import "./input.css";
import type { Feature } from "../../core/features";
import { inputCommands } from "./commands";
import { keyboardSections } from "./keyboard-settings";
import { installHints } from "./hints";
import { installKeyboard } from "./keyboard";
import { installKeyMap } from "./keymap";
import { midi } from "./midi";
import { midiSections } from "./midi-settings";
import { strings } from "@audiorective/i18n/dj-booth/input";

export const feature: Feature = {
  strings,
  settings: [...keyboardSections, ...midiSections],
  commands: inputCommands,
  install(app) {
    const undo = [installKeyMap(app), installKeyboard(app), installHints(app), midi.start(app)];
    return () => undo.forEach((u) => u());
  },
};
