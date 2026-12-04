// Commands the controllers need and the core set does not have: the channel fader as an absolute control and the jog wheel as a relative one.
// They are ordinary commands (typed `args`, `state`), so a key, MIDI, or a tool bridge can call them the same way.
import type { App } from "../../core/app";
import type { CommandDef } from "../../core/commands";
import type { DeckCtl } from "../../state/deckctl";

/** the channel fader taper of the Console mixer (n 0..1 -> gain), written here so Input does not depend on a layout */
export const faderGain = (n: number) => (n <= 0.001 ? 0 : 10 ** ((n - 1) * 2));
export const faderPos = (g: number) => (g <= 0 ? 0 : Math.max(0, 1 + Math.log10(g) / 2));

/** one jog step as a share of the playback rate while playing, and as seconds of travel while paused */
const JOG_RATE = 0.01;
const JOG_MAX = 0.1;
const JOG_SEEK = 0.012;
/** the jog returns to normal speed this long after the last step, like a wheel that stops turning */
const JOG_HOLD_MS = 90;

export function inputCommands(app: App): CommandDef[] {
  const list: CommandDef[] = [];
  for (const ctl of app.decks as readonly DeckCtl[]) {
    const params = { deck: ctl.id };
    let timer = 0;
    list.push({
      id: `deck.${ctl.id}.fader.set`,
      group: ctl.id,
      label: "cmd.faderSet",
      params,
      args: { level: { type: "number", min: 0, max: 1, description: "channel fader position, 0 = closed, 1 = fully open" } },
      state: () => ({ level: +faderPos(ctl.strip.channel.params.gain.value).toFixed(3) }),
      run: (a) => (ctl.strip.channel.params.gain.value = faderGain(a!.level as number)),
    });
    list.push({
      id: `deck.${ctl.id}.jog`,
      group: ctl.id,
      label: "cmd.jog",
      params,
      args: {
        steps: { type: "integer", min: -63, max: 63, description: "wheel steps turned: + forward. Playing: a temporary tempo bend; paused: a scrub" },
      },
      run: (a) => {
        const steps = a!.steps as number;
        if (!ctl.track.value || steps === 0) return;
        if (ctl.deck.cells.playing.value) {
          ctl.nudge(Math.max(-JOG_MAX, Math.min(JOG_MAX, steps * JOG_RATE)));
          window.clearTimeout(timer);
          timer = window.setTimeout(() => ctl.nudge(0), JOG_HOLD_MS);
        } else ctl.deck.seek(Math.max(0, ctl.deck.positionAt() + steps * JOG_SEEK));
      },
    });
  }
  return list;
}
