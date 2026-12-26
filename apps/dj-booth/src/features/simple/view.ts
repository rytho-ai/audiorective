// features/simple/view.ts: the Simple layout: two deck cards, the mix card between them, "Up next" below. Built once per mount; cells and
// the frame loop update it. Every action is a command (buttons call `app.commands.run`), so keys, MIDI and tools do the same.
import type { App } from "../../core/app";
import { deckDropZone, trackDraggable } from "../../core/dnd";
import { t } from "../../i18n";
import { Scope } from "../../core/scope";
import { defineSetting } from "../../core/settings";
import { crossfadeGains } from "../../engine/crossfader";
import { KILL_DB } from "../../engine/strip";
import { camelot } from "../../engine/key";
import type { DeckCtl } from "../../state/deckctl";
import type { TrackEntry } from "../../state/tracks";
import { fmtBpm, h, setAttr, setText, svg } from "../../ui/dom";
import { chordReadout } from "../../ui/chord";
import { hintsFor, setKeyBadge } from "../../ui/key";
import { cmdBtn, lit } from "../../ui/widgets";
import { controllerFor, type SimpleController } from "./controller";
import { SimpleWave } from "./wave";
import { analysisProgress, progressRow } from "../../ui/wave";

/** "More controls" is remembered per browser */
export const moreControls = defineSetting("simple.more", false);

const icon = (path: string, size = 14, extra: Record<string, string | number> = {}) =>
  svg(
    "svg",
    { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "aria-hidden": "true", ...extra },
    svg("path", { d: path }),
  ) as unknown as Node;

/** Up next order: the tempo fit groups come in this order, a key that mixes breaks ties inside a group */
const FIT_ORDER = { easy: 0, faster: 1, slower: 1, jump: 2, unknown: 3 } as const;
const HINT_ORDER = { same: 0, step: 1, relative: 2 } as const;

const barsText = (key: string, n: number) => (n === 1 ? t(`${key}.one`) : t(key, { n }));

function deckCard(scope: Scope, app: App, ctl: DeckCtl, sx: SimpleController) {
  const id = ctl.id;
  const cmd = (s: string) => `deck.${id}.${s}`;
  const wave = new SimpleWave(ctl);
  const badge = h("span", { class: "sx-badge" }, id);
  const title = h("span", { class: "sx-title" });
  const artist = h("span", { class: "sx-artist" });
  const live = h("span", { class: "sx-live", hidden: true }, h("span", { class: "sx-live-dot" }), t("simple.playing"));
  const chip = h("span", { class: "sx-chip-bar", hidden: true });
  const empty = h("div", { class: "sx-empty" }, h("strong", {}, t("simple.empty")), h("span", {}, t("simple.emptyHint", { deck: id })));
  const waveBox = h("div", { class: "sx-wave-box" }, wave.el, chip, empty);
  const coming = h("span", { class: "sx-coming" });
  // while a song loads or its beats are found, the same bar as the other layouts replaces the line
  const prog = progressRow("sx-progress");
  const beats = [0, 1, 2, 3].map(() => h("span", { class: "sx-beat" }));
  const beatBox = h("span", { class: "sx-beats", role: "img" }, ...beats);
  const playIcon = svg("path", { d: "M7 5v14l12-7z" });
  const pauseIcon = svg("g", {}, svg("rect", { x: 6, y: 5, width: 4, height: 14, rx: 1 }), svg("rect", { x: 14, y: 5, width: 4, height: 14, rx: 1 }));
  const playSvg = svg("svg", { width: 28, height: 28, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" }, playIcon);
  const play = cmdBtn(app, cmd("play"), playSvg as unknown as Node, { class: "sx-play" });
  const syncLabel = h("span");
  const sync = cmdBtn(app, cmd("sync"), syncLabel, { class: "sx-sync", aria: app.commands.label(cmd("sync")) });
  const bpm = h("span", { class: "sx-bpm" });
  const bpmNote = h("span", { class: "sx-bpm-note" });
  const keyEl = h("span", { class: "sx-key", "data-role": "deck-key" });
  const chord = chordReadout("sx-chord");
  const head = h("div", { class: "sx-card-head" }, badge, h("div", { class: "sx-titles" }, title, artist), live);
  const transport = h(
    "div",
    { class: "sx-transport" },
    play,
    sync,
    h("div", { class: "sx-grow" }),
    h("div", { class: "sx-bpm-col" }, h("span", { class: "sx-bpm-row" }, keyEl, bpm), chord.el, bpmNote),
  );

  // ---- More controls: the three EQ bands, two loops, echo
  const more = h("div", { class: "sx-more" });
  const bands = (["high", "mid", "low"] as const).map((band) => {
    const input = h("input", {
      type: "range",
      min: KILL_DB,
      max: 6,
      step: 0.5,
      "aria-label": `${t(`simple.eq.${band}`)} ${id}`,
      "data-band": band,
    });
    const text = h("span", { class: "sx-eq-val" });
    scope.on(input, "input", () => app.commands.run(cmd("eq"), "down", { band, db: Number(input.value) }));
    scope.on(input, "dblclick", () => app.commands.run(cmd("eq"), "down", { band, db: 0 }));
    const row = h("label", { class: "sx-eq-row" }, t(`simple.eq.${band}`), input, text);
    return { row, input, text, band };
  });
  const loopBtns = [4, 8].map((n) => cmdBtn(app, cmd(`loop.${n}`), t("simple.loop.beats", { n }), { class: "sx-pill" }));
  const echoState = h("span", {}, t("simple.echo.off"));
  const echo = h("button", { class: "sx-pill", type: "button", "data-cmd": `simple.echo.${id}` }, echoState);
  scope.on(echo, "click", () => app.commands.run(`simple.echo.${id}`));
  more.append(
    ...bands.map((b) => b.row),
    h("div", { class: "sx-extra" }, t("simple.loop"), ...loopBtns, h("span", { class: "sx-gap" }, t("simple.echo")), echo),
  );

  const card = h(
    "section",
    { class: "sx-card sx-deck", "data-deck": id, "aria-label": t("simple.deck", { deck: id }) },
    head,
    waveBox,
    h("div", { class: "sx-row-between" }, coming, prog.el, beatBox),
    transport,
    more,
  );
  deckDropZone(scope, app, card, ctl);

  let shownMore: boolean | null = null;
  let lastBeat = -2;
  const refresh = () => {
    const track = ctl.track.value;
    const playing = ctl.deck.cells.playing.value;
    setText(title, track?.title ?? t("simple.deck", { deck: id }));
    setText(artist, track?.artist ?? "");
    live.hidden = !playing;
    empty.hidden = !!track;
    lit(play, playing);
    play.setAttribute("aria-label", t(playing ? "simple.pause" : "simple.play", { deck: id }));
    playSvg.replaceChildren(playing ? pauseIcon : playIcon);
    lit(sync, ctl.sync.value);
    setText(syncLabel, ctl.sync.value ? t("simple.synced") : t("simple.sync"));
    const eff = ctl.effectiveBpm;
    setText(bpm, fmtBpm(eff));
    setKeyBadge(keyEl, ctl.key.value, ctl.keyShift.value);
    const orig = ctl.bpm;
    setText(
      bpmNote,
      eff !== null && orig !== null && Math.abs(eff - orig) > 0.05 ? t("simple.bpmChanged", { from: orig.toFixed(1) }) : t("simple.bpm"),
    );
    for (const b of bands) {
      const v = ctl.strip.params[b.band].value;
      if (document.activeElement !== b.input && b.input.value !== String(v)) b.input.value = String(v);
      setText(b.text, v <= KILL_DB + 0.5 ? t("simple.eq.cut") : `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`);
    }
    const fx = sx.echoOn(id);
    lit(echo, fx);
    setText(echoState, fx ? t("simple.echo.on") : t("simple.echo.off"));
    for (const [i, n] of [4, 8].entries()) lit(loopBtns[i]!, ctl.loopBeats.value === n);
    const on = moreControls.value;
    if (on !== shownMore) {
      shownMore = on;
      more.hidden = !on;
    }
  };
  scope.sub(ctl.track, refresh, false);
  scope.sub(ctl.sync, refresh, false);
  scope.sub(ctl.deck.cells.playing, refresh, false);
  scope.sub(moreControls, refresh, false);
  scope.sub(ctl.baseGrid, refresh, false);
  scope.sub(ctl.key, refresh, false);
  scope.sub(ctl.keyShift, refresh, false);
  refresh();

  const frame = () => {
    refresh();
    const pos = app.position(ctl);
    chord.update(ctl, pos);
    const hx = wave.draw(pos);
    const track = ctl.track.value;
    const a = ctl.analysis.value;
    const grid = ctl.grid;
    const bar = track && grid ? sx.barNumber(ctl, pos) : null;
    chip.hidden = bar === null || hx === null;
    if (bar !== null && hx !== null) {
      setText(chip, t("simple.bar", { n: bar }));
      chip.style.left = hx > 0.85 ? "" : `calc(${(hx * 100).toFixed(2)}% + 6px)`;
      chip.style.right = hx > 0.85 ? "6px" : "";
    }
    // under the waveform: real analysis progress until the grid exists, then where the next drop / phrase / the end is
    const busy = analysisProgress(ctl);
    prog.update(busy);
    let line = "";
    if (busy) line = "";
    else if (track && !grid) {
      line = ctl.error.value ?? (a.kind === "failed" ? t("deck.analysisFailed", { reason: a.message }) : "");
    } else if (track) {
      const c = sx.coming(ctl, pos);
      if (c) line = barsText(c.key, c.params?.n ?? 0);
    }
    setText(coming, line);
    // the 4 beat squares follow the bar phase; before the grid exists they stay dark
    const ph = playing(ctl) && grid ? ctl.phase(ctl.deck.positionAt(app.now)) : null;
    const beat = ph === null ? -1 : Math.floor(ph) % 4;
    if (beat !== lastBeat) {
      lastBeat = beat;
      beats.forEach((b, i) => setAttr(b, "data-state", i === beat ? (i === 0 ? "down" : "on") : "off"));
      setAttr(beatBox, "aria-label", beat < 0 ? "" : t("simple.beat", { n: beat + 1 }));
    }
  };
  scope.add(app.onFrame(frame));
  return card;
}

const playing = (c: DeckCtl) => c.deck.cells.playing.value;

function mixCard(scope: Scope, app: App, sx: SimpleController) {
  const matchText = h("span");
  const check = icon("M5 12l5 5 9-10", 16, { "stroke-width": 2.4 });
  const match = h("div", { class: "sx-match", "data-state": "none" }, check, matchText);
  const levelA = h("div", { class: "sx-level", "data-deck": "A" });
  const levelB = h("div", { class: "sx-level", "data-deck": "B" });
  const meter = (el: HTMLElement) => h("div", { class: "sx-well" }, el);
  const slider = h("input", { class: "sx-fader", type: "range", min: 0, max: 100, "aria-label": t("simple.crossfader"), "data-role": "crossfader" });
  scope.on(slider, "input", () => app.commands.run("xfader.set", "down", { position: Number(slider.value) / 100 }));
  scope.on(slider, "dblclick", () => app.commands.run("xfader.nudge.center"));
  const fadeText = h("span", { class: "sx-fade-text" });
  const bassLabel = h("span", { class: "sx-bass-label" }, t("simple.swap"));
  const bassText = h("span", { class: "sx-bass-text" });
  const swap = h("button", { class: "sx-swap", type: "button", "data-cmd": "simple.swapBass" }, bassLabel, bassText);
  scope.on(swap, "click", () => app.commands.run("simple.swapBass"));
  const blend = h("button", { class: "sx-blend", type: "button", "data-cmd": "simple.blend" });
  scope.on(blend, "click", () => app.commands.run("simple.blend"));
  const card = h(
    "section",
    { class: "sx-card sx-mix", "aria-label": t("simple.mix") },
    match,
    h(
      "div",
      { class: "sx-who" },
      h("span", { class: "sx-caps" }, t("simple.who")),
      h(
        "div",
        { class: "sx-levels" },
        h("span", { class: "sx-ab", "data-deck": "A" }, "A"),
        meter(levelA),
        meter(levelB),
        h("span", { class: "sx-ab", "data-deck": "B" }, "B"),
      ),
      slider,
      fadeText,
    ),
    swap,
    blend,
  );
  const frame = () => {
    const m = sx.match();
    setAttr(match, "data-state", m.state);
    setText(
      matchText,
      m.state === "none"
        ? t("simple.match.none")
        : m.state === "ok"
          ? t("simple.match.ok")
          : m.state === "phase"
            ? t("simple.match.phase")
            : t("simple.match.tempo", { a: m.a.toFixed(1), b: m.b.toFixed(1) }),
    );
    const xf = app.engine.xf;
    const g = crossfadeGains(xf.pos, xf.curve);
    const heard = sx.heard();
    levelA.style.height = `${(g.a * 100).toFixed(1)}%`;
    levelB.style.height = `${(g.b * 100).toFixed(1)}%`;
    setAttr(levelA, "data-live", String(heard.aOn));
    setAttr(levelB, "data-live", String(heard.bOn));
    const pct = Math.round(xf.pos * 100);
    if (document.activeElement !== slider && slider.value !== String(pct)) slider.value = String(pct);
    setText(
      fadeText,
      !heard.aOn && !heard.bOn
        ? t("simple.fade.silent")
        : pct < 20
          ? t("simple.fade.onlyA")
          : pct > 80
            ? t("simple.fade.onlyB")
            : pct < 45
              ? t("simple.fade.mostlyA")
              : pct > 55
                ? t("simple.fade.mostlyB")
                : t("simple.fade.equal"),
    );
    setText(bassText, t(`simple.swap.${sx.bassOn() === "none" ? "none" : sx.bassOn()}`));
    const inc = sx.incoming;
    if (sx.blend) setText(blend, t("simple.blending", { n: sx.barsLeft() }));
    else setText(blend, t("simple.blend", { deck: inc.id }));
    lit(blend, !!sx.blend);
  };
  scope.add(app.onFrame(frame));
  frame();
  return card;
}

function upNext(scope: Scope, app: App, sx: SimpleController) {
  const list = h("div", { class: "sx-next-list" });
  const notice = h("span", { class: "sx-notice", role: "status", hidden: true });
  const allLabel = h("span");
  const all = h(
    "button",
    { class: "sx-pill", type: "button", "data-role": "all-songs" },
    icon("M20 20l-3.5-3.5M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z"),
    allLabel,
  );
  scope.on(all, "click", () => (app.route.value = "library"));
  const head = h(
    "div",
    { class: "sx-next-head" },
    h("span", { class: "sx-next-title" }, t("simple.next.title")),
    h("span", { class: "sx-next-hint" }, t("simple.next.hint")),
    notice,
    h("div", { class: "sx-grow" }),
    all,
  );
  const loadBtn = (deck: "A" | "B", e: TrackEntry) => {
    const b = h(
      "button",
      {
        class: "sx-load",
        type: "button",
        "data-deck": deck,
        "data-cmd": `library.load.${deck}`,
        "aria-label": t("simple.next.loadAria", { title: e.title, deck }),
      },
      t("simple.next.load", { deck }),
    );
    scope.on(b, "click", (ev) => {
      ev.stopPropagation();
      void app.loadInto(deck === "A" ? app.A : app.B, e);
    });
    return b;
  };
  const render = () => {
    const onDeck = new Set(app.decks.map((c) => c.track.value?.id));
    const ref = sx.referenceBpm();
    const rows = app.library.value
      .filter((e) => !onDeck.has(e.id))
      .map((e) => {
        const bpm = sx.knownBpm(e);
        const key = sx.knownKey(e);
        // best match first: the same key, then one step, then the relative; every deck that matches goes in the tooltip
        const hints = key ? hintsFor(app, e.id, key).sort((a, b) => HINT_ORDER[a.kind] - HINT_ORDER[b.kind]) : [];
        return { e, bpm, key, fit: sx.fit(bpm, ref), hints };
      });
    // the songs that come with the app first, then how well the tempo fits (easy, then faster or slower, then a big jump, then not analysed); inside the
    // same fit a song whose key mixes with a deck comes first, then the smaller tempo difference
    const group = (r: (typeof rows)[number]) => (r.e.crates.includes("album") || r.e.crates.includes("demo") ? 0 : 1);
    rows.sort(
      (a, b) =>
        group(a) - group(b) ||
        FIT_ORDER[a.fit.kind] - FIT_ORDER[b.fit.kind] ||
        Number(!a.hints.length) - Number(!b.hints.length) ||
        (a.fit.diff === b.fit.diff ? 0 : a.fit.diff - b.fit.diff) ||
        a.e.title.localeCompare(b.e.title),
    );
    list.replaceChildren(
      ...(rows.length
        ? rows.slice(0, 3).map((r) => {
            const card = h(
              "div",
              { class: "sx-song", "data-id": r.e.id },
              icon("M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01", 14, { "stroke-width": 3.4, "stroke-linecap": "round" }),
              h(
                "div",
                { class: "sx-song-text" },
                h("span", { class: "sx-song-title" }, r.e.title),
                // only the artist shrinks: the tempo and the key code must stay readable on a narrow card
                h(
                  "span",
                  { class: "sx-song-sub" },
                  h("span", { class: "sx-song-artist" }, r.e.artist),
                  h(
                    "span",
                    { class: "sx-song-meta" },
                    r.bpm === null ? t("simple.next.noBpmShort") : t("simple.next.bpmShort", { bpm: Math.round(r.bpm) }),
                  ),
                  // the Camelot code after the tempo; in the "fits" colour when it mixes with a deck (the tooltip says which and why)
                  r.key
                    ? h(
                        "span",
                        { class: "sx-song-key", "data-fits": String(r.hints.length > 0), title: r.hints.map((x) => x.text).join(" · ") || undefined },
                        ` · ${camelot(r.key)}`,
                      )
                    : null,
                ),
              ),
              h("span", { class: "sx-fit", "data-fit": r.fit.kind }, t(`simple.fit.${r.fit.kind}`)),
              loadBtn("A", r.e),
              loadBtn("B", r.e),
            );
            trackDraggable(scope, card, () => r.e);
            return card;
          })
        : [h("p", { class: "sx-none" }, t("simple.next.empty"))]),
    );
    setText(allLabel, t("simple.next.all", { n: app.library.value.length }));
  };
  scope.sub(app.library, render);
  for (const c of app.decks) {
    scope.sub(c.track, render, false);
    scope.sub(c.baseGrid, render, false);
    scope.sub(c.effectiveKey, render, false);
  }
  scope.sub(app.notice, (n) => {
    notice.hidden = !n;
    setText(notice, n?.text ?? "");
    notice.dataset.kind = n?.kind ?? "";
  });
  return h("section", { class: "sx-next", "aria-label": t("simple.next.title") }, head, list);
}

export function mountSimple(root: HTMLElement, app: App) {
  const scope = new Scope();
  const sx = controllerFor(app);
  const toggle = h("button", { class: "sx-more-btn", type: "button", "data-role": "more" });
  const sync = () => {
    setText(toggle, t(moreControls.value ? "simple.fewer" : "simple.more"));
    lit(toggle, moreControls.value);
  };
  scope.on(toggle, "click", () => (moreControls.value = !moreControls.value));
  scope.sub(moreControls, sync);
  app.headerSlot?.replaceChildren(toggle);
  scope.add(() => toggle.remove());
  const a = deckCard(scope, app, app.A, sx);
  const b = deckCard(scope, app, app.B, sx);
  const main = h("main", { class: "sx-main" }, a, mixCard(scope, app, sx), b);
  root.append(h("div", { class: "simple" }, main, upNext(scope, app, sx)));
  return () => scope.dispose();
}
