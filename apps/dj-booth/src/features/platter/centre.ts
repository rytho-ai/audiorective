// The Platter centre column: LOAD A / browse / LOAD B, the screen (waves or track list), mixer knobs with a master VU, channel faders
// and the crossfader. Everything changes through commands, DeckCtl or the same params the Console mixer sets.
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import type { Scope } from "../../core/scope";
import type { TrackEntry } from "../../state/tracks";
import { channelKnob, type ChannelKnob } from "../../ui/channel";
import { chordReadout } from "../../ui/chord";
import { setKeyBadge } from "../../ui/key";
import { fmtBpm, fmtTime, h, setText } from "../../ui/dom";
import { WaveView, analysisProgress, progressRow } from "../../ui/wave";
import { cmdBtn, lit, levelBar, svgKnob } from "../../ui/widgets";
import { trackDraggable } from "../../core/dnd";
import { faderGain } from "../console/mixer";
import type { FxTarget } from "../../engine/fx";
import { fader } from "./slider";

const faderPos = (g: number) => (g <= 0 ? 0 : 1 + Math.log10(g) / 2);
const CHANNEL: ChannelKnob[] = ["trim", "high", "mid", "low", "filter"];

export function mountCentre(scope: Scope, app: App) {
  // ---- browse bar
  let view: "waves" | "list" = "waves";
  const showList = () => setView("list");
  const loadA = cmdBtn(app, "library.loadSelected.A", t("platter.loadA"), { class: "pl-load", aria: t("platter.loadA") });
  const loadB = cmdBtn(app, "library.loadSelected.B", t("platter.loadB"), { class: "pl-load", aria: t("platter.loadB") });
  loadA.dataset.deck = "A";
  loadB.dataset.deck = "B";
  const up = cmdBtn(app, "library.browse.up", "▲", { class: "pl-browse", aria: t("platter.browse.up") });
  const down = cmdBtn(app, "library.browse.down", "▼", { class: "pl-browse", aria: t("platter.browse.down") });
  for (const b of [loadA, loadB, up, down]) b.addEventListener("click", showList);
  const viewB = h("button", { class: "btn pl-view", type: "button", "data-role": "view" });
  scope.on(viewB, "click", () => setView(view === "waves" ? "list" : "waves"));
  const bar = h("div", { class: "pl-browse-bar" }, loadA, h("div", { class: "pl-updown" }, up, down), loadB, viewB);

  // ---- screen: heads, waves, list
  const heads = app.decks.map((c) => {
    const name = h("span", { class: "pl-head-name" });
    const meta = h("span", { class: "pl-head-meta" });
    const prog = progressRow("pl-progress");
    const key = h("span", { class: "pl-head-key", "data-role": "deck-key" });
    const chord = chordReadout("pl-head-chord");
    return {
      c,
      name,
      meta,
      key,
      chord,
      prog,
      el: h("div", { class: "pl-head", "data-deck": c.id }, name, h("div", { class: "pl-head-row" }, meta, key, chord.el), prog.el),
    };
  });
  const waves = app.decks.map((c) => new WaveView(scope, "vertical", c.id));
  const wavesEl = h("div", { class: "pl-waves", role: "img", "aria-label": t("platter.wavesAria") }, ...waves.map((w) => w.el));
  const listEl = h("div", { class: "pl-list", role: "listbox" });
  const foot = h("span", { class: "pl-foot", role: "status" });
  const screen = h(
    "div",
    { class: "pl-screen", role: "region", "aria-label": t("platter.screen.aria") },
    h("div", { class: "pl-heads" }, ...heads.map((x) => x.el)),
    wavesEl,
    h("div", { class: "pl-list-wrap" }, listEl),
    foot,
  );
  function setView(v: "waves" | "list") {
    view = v;
    screen.dataset.view = v;
    viewB.textContent = v === "list" ? t("platter.view.waves") : t("platter.view.browse");
    lit(viewB, v === "list");
  }
  setView("waves");

  const deckOf = (e: TrackEntry) => app.decks.find((c) => c.track.value?.id === e.id)?.id ?? null;
  const renderList = () => {
    const rows = app.browseList();
    if (!rows.length) {
      listEl.replaceChildren(h("div", { class: "pl-empty" }, t("platter.list.empty")));
      return;
    }
    listEl.replaceChildren(
      ...rows.map((e) => {
        const on = deckOf(e);
        const row = h(
          "div",
          { class: "pl-row", role: "option", "aria-selected": String(e.id === app.selected.value), "data-id": e.id, "data-deck": on ?? undefined },
          h("span", { class: "pl-row-title" }, e.title),
          h("span", { class: "pl-row-meta" }, on ? t("platter.list.onDeck", { deck: on }) : e.duration ? fmtTime(e.duration, false) : ""),
        );
        row.addEventListener("click", () => (app.selected.value = e.id));
        trackDraggable(scope, row, () => e);
        return row;
      }),
    );
    listEl.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  scope.sub(app.library, renderList);
  scope.sub(app.selected, renderList, false);
  for (const c of app.decks) scope.sub(c.track, renderList, false);

  // ---- knobs
  const fxState = app.engine.fx.state;
  const fxKnob = (id: "A" | "B") =>
    svgKnob(scope, {
      label: "FX",
      aria: t("platter.knob.fxAria", { deck: id }),
      home: 0,
      get: () => (fxState.on && fxState.target.has(id as FxTarget) ? fxState.level[id] : 0),
      set: (n) => {
        // each deck has its own send level (the Send from Channel.send), so a deck's FX knob sets only that deck's amount
        if (n > 0.01) {
          fxState.target.add(id as FxTarget);
          fxState.on = true;
          fxState.level[id] = n;
        } else {
          fxState.target.delete(id as FxTarget);
          if (!fxState.target.size) fxState.on = false;
        }
        app.refreshFx();
      },
      text: (n) => `${Math.round(n * 100)}%`,
    });
  const cueMix = svgKnob(scope, {
    label: "CUE MIX",
    aria: t("platter.knob.cueMix"),
    home: 0.5,
    get: () => app.engine.phones.mix,
    set: (n) => {
      app.engine.phones.mix = n;
      app.engine.phones.applyMix();
    },
    text: (n) => `${Math.round(n * 100)}%`,
  });
  const cueLevel = app.engine.phones.nodes.cueLevel.gain;
  const phonesKnob = svgKnob(scope, {
    label: "PHONES",
    aria: t("platter.knob.phones"),
    home: 0.8,
    get: () => cueLevel.value,
    set: (n) => (cueLevel.value = n),
    text: (n) => `${Math.round(n * 100)}%`,
  });
  const refreshers: (() => void)[] = [];
  const col = (...knobs: { el: HTMLElement; refresh: () => void }[]) => {
    for (const k of knobs) refreshers.push(k.refresh);
    return h("div", { class: "pl-kcol" }, ...knobs.map((k) => k.el));
  };
  const channelCol = (id: "A" | "B") => {
    const ctl = id === "A" ? app.A : app.B;
    const ks = CHANNEL.map((k) => {
      const knob = channelKnob(scope, ctl, k);
      knob.el.dataset.accent = id.toLowerCase();
      knob.el.dataset.knob = k;
      return knob;
    });
    const c = col(...ks);
    c.dataset.deck = id;
    return c;
  };
  const fxA = fxKnob("A");
  const fxB = fxKnob("B");
  const master = levelBar(12, true);
  master.el.setAttribute("aria-label", t("platter.master"));
  master.el.dataset.role = "master-meter";
  const knobs = h(
    "div",
    { class: "pl-knobs" },
    channelCol("A"),
    col(fxA, cueMix),
    h("div", { class: "pl-vu" }, master.el),
    col(fxB, phonesKnob),
    channelCol("B"),
  );

  // ---- faders
  const chanFader = (id: "A" | "B") => {
    const ctl = id === "A" ? app.A : app.B;
    const p = ctl.strip.channel.params.gain;
    const f = fader(scope, {
      vertical: true,
      label: t("mixer.fader", { deck: id }),
      get: () => faderPos(p.value),
      set: (n) => (p.value = faderGain(n)),
      home: 1,
      data: { role: "fader", deck: id },
    });
    const lbl = h("span", { class: "pl-fader-label", "data-deck": id }, id);
    refreshers.push(f.refresh);
    return h("div", { class: "pl-fader", "data-deck": id }, f.el, lbl);
  };
  const xf = fader(scope, {
    vertical: false,
    label: t("mixer.crossfader"),
    get: () => app.engine.xf.pos,
    set: (n) => {
      app.engine.xf.pos = n;
      app.engine.applyCrossfade();
    },
    home: 0.5,
    data: { role: "crossfader" },
  });
  scope.on(xf.el, "dblclick", () => app.commands.run("xfader.nudge.center"));
  refreshers.push(xf.refresh);
  const faders = h("div", { class: "pl-faders" }, chanFader("A"), chanFader("B"));

  const el = h("section", { class: "pl-centre", "aria-label": t("mixer.title") }, bar, screen, knobs, faders, h("div", { class: "pl-xf" }, xf.el));

  scope.add(
    app.onFrame(() => {
      refreshers.forEach((r) => r());
      master.set(app.engine.master.cells.level.value);
      heads.forEach(({ c, name, meta, key, chord, prog }, i) => {
        const tr = c.track.value;
        const busy = analysisProgress(c);
        prog.update(busy);
        meta.hidden = !!busy;
        key.hidden = !!busy || !c.key.value;
        setKeyBadge(key, c.key.value, c.keyShift.value);
        chord.update(c, app.position(c));
        chord.el.hidden = chord.el.hidden || !!busy;
        setText(name, tr?.title ?? t("platter.head.empty"));
        setText(meta, tr ? `${fmtBpm(c.effectiveBpm)} · −${fmtTime(c.deck.duration - app.position(c), false)}` : "");
        if (view === "waves") waves[i]!.draw(c, app.position(c));
      });
      const n = app.notice.value;
      setText(foot, n ? n.text : t("platter.hint"));
      foot.dataset.kind = n?.kind ?? "";
    }),
  );
  return { el, refreshers };
}
