// Play history: counts a track as played once it has been on air for 30 s of one load (state/history.ts) and offers `history.copy`
// (the set's tracklist to the clipboard) and `history.clear`. The History crate and the played mark live in the library views.
import type { App } from "../../core/app";
import type { Feature } from "../../core/features";
import { crossfadeGains } from "../../engine/crossfader";
import { PLAYED_AFTER } from "../../state/history";
import type { DeckCtl } from "../../state/deckctl";
import type { TrackEntry } from "../../state/tracks";
import { strings } from "@audiorective/i18n/dj-booth/history";

/** the deck reaches the master: playing, its channel fader up and the crossfader letting it through (gain above about -26 dB) */
function onAir(app: App, ctl: DeckCtl): boolean {
  if (!ctl.deck.cells.playing.value || !ctl.track.value) return false;
  const xf = app.engine.xf;
  const assign = xf.assign[ctl.id];
  const g = crossfadeGains(xf.pos, xf.curve);
  const xfGain = assign === "thru" ? 1 : assign === "A" ? g.a : g.b;
  return ctl.strip.channel.params.gain.value * xfGain > 0.05;
}

export function installHistory(app: App) {
  // per deck: the load being counted, its seconds on air, when they began, and whether it is already in the list
  const state = new Map<"A" | "B", { track: TrackEntry | null; seconds: number; since: number; logged: boolean }>();
  for (const c of app.decks) state.set(c.id, { track: null, seconds: 0, since: 0, logged: false });
  const STEP = 1;
  const timer = window.setInterval(() => {
    for (const c of app.decks) {
      const s = state.get(c.id)!;
      const track = c.track.value;
      // a new load starts a new count; the same object again (a reload of the deck) is a new load too only if it was unloaded between
      if (track !== s.track) Object.assign(s, { track, seconds: 0, since: 0, logged: false });
      if (!track || s.logged || !onAir(app, c)) continue;
      if (s.seconds === 0) s.since = Date.now();
      s.seconds += STEP;
      if (s.seconds >= PLAYED_AFTER) {
        s.logged = true;
        app.history.add({ trackId: track.id, title: track.title, artist: track.artist, deck: c.id, at: s.since, bpm: c.bpm });
      }
    }
  }, STEP * 1000);
  return () => clearInterval(timer);
}

export const feature: Feature = {
  strings,
  commands: (app) => [
    {
      id: "history.copy",
      group: "browser",
      label: "cmd.historyCopy",
      run: () => {
        const text = app.history.tracklist();
        if (!text) return app.notify("history.empty", {}, "info");
        navigator.clipboard.writeText(text).then(
          () => app.notify("history.copied", { n: app.history.set().length }, "info"),
          () => app.notify("history.copyFailed"),
        );
      },
      state: () => ({ played: app.history.set().map((r) => ({ title: r.title, artist: r.artist, deck: r.deck, at: new Date(r.at).toISOString() })) }),
    },
    { id: "history.clear", group: "browser", label: "cmd.historyClear", run: () => app.history.clear() },
  ],
  install: installHistory,
};
