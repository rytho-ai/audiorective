// The same model runs in the audio thread and in the pitch tests.
import { defineModule, dsp, jack } from "@audiorective/core";
// oxlint-disable-next-line import/default -- Vite exposes the worklet source as a string via ?raw.
import model from "./model.js?raw";

export const GlassTrumpet = defineModule({
  type: "glass-trumpet",
  title: "Glass Trumpet",
  params: {},
  jacks: { note: jack.controlIn({ label: "Concert MIDI" }), breath: jack.controlIn({ label: "Breath" }), out: jack.audioOut() },
  dsp: dsp({
    prelude: model.replace(/^export /gm, ""),
    state: () => ({ player: new LiveTrumpet(sampleRate) }),
    sample({ inputs, outputs, state }) {
      outputs.out = state.player.sample(inputs.note, inputs.breath);
    },
  }),
});

// Constant sources carry controls only. Their native start, stop and ended
// follow Clock ownership, even if a tempo edit cancels a future note.
const effort = (force) => 0.65 + 0.0009 * force;
export function blow(trumpet, written, force, when, off, accent) {
  const ctx = trumpet.jacks.note.node.context;
  const pitch = ctx.createConstantSource(),
    breath = ctx.createConstantSource();
  pitch.offset.value = written - 2;
  breath.offset.value = effort(force);
  if (off !== undefined) {
    const duration = off - when;
    const level = accent ? 0.71 : 0.68;
    breath.offset.setValueAtTime(level * 0.98, when);
    breath.offset.linearRampToValueAtTime(level * 1.055, when + 0.33 * duration);
    breath.offset.linearRampToValueAtTime(level * 1.025, when + 0.66 * duration);
    breath.offset.linearRampToValueAtTime(level * 0.95, off);
  }
  pitch.connect(trumpet.jacks.note.node);
  breath.connect(trumpet.jacks.breath.node);
  pitch.start(when);
  breath.start(when);
  return { pitch, breath, base: written, bend: 0 };
}
export function move(voice, written, force) {
  const t = voice.pitch.context.currentTime;
  voice.bend = (written - voice.base) * 100;
  voice.pitch.offset.setValueAtTime(written - 2, t);
  voice.breath.offset.setValueAtTime(effort(force), t);
}
export function end(voice, when = voice.pitch.context.currentTime) {
  voice.pitch.stop(when);
  voice.breath.stop(when);
}
