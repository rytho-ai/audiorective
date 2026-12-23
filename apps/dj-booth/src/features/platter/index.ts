// Platter layout: a controller-style face. Two big platters that follow the real playhead (drag = jog), pitch faders, pad modes, CUE /
// PLAY, a centre screen (waves or browse, LOAD A / B) and a compact mixer. Everything changes through commands and DeckCtl, so nothing
// here touches the engine directly except the mixer knobs the Console sets the same way.
import "./platter.css";
import type { App } from "../../core/app";
import type { CommandDef } from "../../core/commands";
import type { Feature } from "../../core/features";
import { Scope } from "../../core/scope";
import type { DeckCtl } from "../../state/deckctl";
import { h } from "../../ui/dom";
import { mountCentre } from "./centre";
import { mountPlatterDeck } from "./deck";
import { ROLL_BEATS, slip } from "./state";
import { strings } from "@audiorective/i18n/dj-booth/platter";

/** commands of this layout, registered for both decks so keys, MIDI and tools can reach them too */
function platterCommands(app: App): CommandDef[] {
  const out: CommandDef[] = [];
  for (const ctl of app.decks) out.push(...deckCommands(app, ctl));
  return out;
}

function deckCommands(app: App, ctl: DeckCtl): CommandDef[] {
  const id = ctl.id;
  const list: CommandDef[] = [
    {
      id: `deck.${id}.scrub`,
      group: id,
      label: "cmd.platter.scrub",
      params: { deck: id },
      args: {
        seconds: {
          type: "number",
          min: -30,
          max: 30,
          description: "move a paused deck by this many seconds (silent: it only moves the playhead, use the platter drag to scratch)",
        },
      },
      run: (a) => {
        if (ctl.deck.cells.playing.value) return app.notify("platter.scrub.playing", { deck: id });
        if (ctl.track.value) ctl.deck.seek(ctl.deck.positionAt() + (a!.seconds as number));
      },
    },
  ];
  for (const n of ROLL_BEATS) {
    // a beat roll: the loop runs while the pad is held; with SLIP on the track carries on where it would have been
    let from: { pos: number; at: number } | null = null;
    list.push({
      id: `deck.${id}.roll.${n}`,
      group: id,
      label: "cmd.platter.roll",
      params: { deck: id, n },
      run: () => {
        if (!ctl.grid || !ctl.track.value) return;
        from = { pos: ctl.deck.positionAt(), at: ctl.deck.context.currentTime };
        ctl.beatLoop(n);
      },
      release: () => {
        const f = from;
        from = null;
        if (!f) return;
        ctl.loopExit();
        if (slip.value && ctl.deck.cells.playing.value) ctl.deck.seek(f.pos + (ctl.deck.context.currentTime - f.at) * ctl.deck.effectiveRate);
      },
    });
  }
  return list;
}

export const feature: Feature = {
  strings,
  commands: platterCommands,
  layouts: [
    {
      id: "platter",
      label: "layout.platter",
      blurb: "layout.platter.blurb",
      order: 30,
      mount(root, app) {
        const scope = new Scope();
        app.headerSlot?.replaceChildren();
        const a = mountPlatterDeck(scope, app, app.A);
        const b = mountPlatterDeck(scope, app, app.B);
        const centre = mountCentre(scope, app);
        root.replaceChildren(h("div", { class: "platter-layout" }, a.el, centre.el, b.el));
        return () => scope.dispose();
      },
    },
  ],
};
