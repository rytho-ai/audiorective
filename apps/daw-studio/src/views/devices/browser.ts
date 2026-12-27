// Browser panel (side 瀏覽): instruments, effects and the session sample library, all applied to one visible target track.
// Clicking only auditions; a button (or a drag onto a track) commits. Every commit is one undo step with a 復原 toast.
import { cell, computed, effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t as tl, type MsgId } from "../../i18n";
import { trackColor } from "../../colors";
import { toast, openPopover } from "../../io/toast";
import { INSTRUMENT_PRESETS, type InstrumentPreset } from "../../demo/sounds";
import {
  LICENCES_URL,
  PLUGIN_GROUPS,
  about,
  addFromCatalogue,
  adding,
  loadCatalogue,
  isPort,
  offered,
  placeFor,
  stopAdding,
  shotUrl,
  type CataloguePlugin,
  type PluginGroup,
} from "./catalogue";
import { EFFECT_TYPES, addEffect, effectLabel } from "./effects";
import { pickerOpen } from "./webclap-card";
import { noteLabel } from "./devices";
import { importSamples, placeSample, sampleLibrary } from "../audition/library";
import { installDrop, setDragging } from "../audition/drop";
import { auditionRangeOf, mountRangeAudition, toggleRangeAudition } from "../audition/range";
/** The built-in instrument's name in the current language (the name stored in a song stays as it was added). */
const presetName = (p: InstrumentPreset) => tl(`devices.preset.${p.id}` as MsgId);

import "./devices.css";
import "./browser.css";

type Tab = "inst" | "fx" | "plug" | "smp";
/** The open tab (page state). */
const browserTab = cell<Tab>("inst");
/** Opens the plug-ins for a track, from the device panel that shows it. */
export function browsePlugins(app: App, trackId: string): void {
  app.ui.selectedTrackId.value = trackId;
  browserTab.value = "plug";
  app.ui.side.value = "browser";
}
const KIND = {
  get midi() {
    return tl("browser.kind.midi");
  },
  get audio() {
    return tl("browser.kind.audio");
  },
  get bus() {
    return tl("browser.kind.bus");
  },
};

/** Plays a preset: a drum hit pattern for kits, a short arpeggio around the target track's own pitch range for the rest. */
function previewPreset(app: App, preset: InstrumentPreset, centre: number | null): void {
  const ctx = app.ctx;
  void ctx.resume();
  const sr = ctx.sampleRate;
  const zones = preset.zones(sr);
  const out = new GainNode(ctx, { gain: 0.7 });
  out.connect(app.ws.output); // a preview of a preset the track does not have yet: straight to the Workspace output
  const play = (pcm: Float32Array, semitones: number, at: number, hold: number) => {
    const buf = ctx.createBuffer(1, pcm.length, sr);
    buf.copyToChannel(new Float32Array(pcm), 0);
    const src = new AudioBufferSourceNode(ctx, { buffer: buf, playbackRate: Math.pow(2, semitones / 12) });
    const g = new GainNode(ctx);
    g.gain.setValueAtTime(1, ctx.currentTime + at + hold);
    g.gain.linearRampToValueAtTime(0, ctx.currentTime + at + hold + 0.25);
    src.connect(g).connect(out);
    src.start(ctx.currentTime + at);
    src.stop(ctx.currentTime + at + hold + 0.3);
  };
  if (preset.kit) {
    [36, 38, 42, 36, 38].forEach((key, i) => {
      const z = zones.find((x) => x.lowNote === key);
      if (z) play(z.pcm, 0, i * 0.22, 1.5);
    });
  } else {
    const z = zones[0]!;
    const base = Math.min(z.highNote - 7, Math.max(z.lowNote, centre ?? z.rootNote)); // the heard key stays inside the zone
    [0, 4, 7, 12].forEach((st, i) => play(z.pcm, base + Math.min(st, z.highNote - base) - z.rootNote, i * 0.28, 0.5));
  }
  setTimeout(() => out.disconnect(), 4000);
}

export function mountBrowser(root: HTMLElement, app: App): () => void {
  const d = disposer();
  let group: PluginGroup | "all" = "all";
  let query = "";
  let drawn = "";
  const el = h("div", { class: "br" });
  root.append(el);

  const selTrack = () => {
    const id = app.ui.selectedTrackId.value;
    return app.project.tracks.find((t) => t.id === id) ?? null;
  };
  const lib = sampleLibrary(app);

  // ---- target chip: which track gets what the panel commits
  const chip = h("button", { class: "br-chip", "data-role": "target", "aria-haspopup": "listbox" });
  const targetRow = h("div", { class: "br-targetrow" }, h("span", { class: "br-tlabel", text: tl("browser.addTo") }), chip);
  let closeMenu: (() => void) | null = null;
  chip.addEventListener("click", () => {
    if (closeMenu) return closeMenu();
    const menu = h("div", { class: "br-menu", role: "listbox" });
    for (const t of app.project.tracks) {
      menu.append(
        h(
          "button",
          {
            class: "br-menuitem",
            role: "option",
            "data-track": t.id,
            "aria-selected": String(t.id === app.ui.selectedTrackId.value),
            onclick: () => {
              app.ui.selectedTrackId.value = t.id;
              closeMenu?.();
            },
          },
          h("span", { class: "br-dot", style: { background: trackColor(app.project, t.id) } }),
          h("span", { class: "br-name", text: t.name }),
          h("span", { class: "br-tag", text: KIND[t.kind] }),
        ),
      );
    }
    if (!app.project.tracks.length) menu.append(h("div", { class: "br-empty", text: tl("browser.noTracks") }));
    closeMenu = openPopover(chip, menu, () => (closeMenu = null));
  });

  const fxChain = h("div", { class: "br-chain", "data-role": "chain" });
  const rangeBtn = h("button", { class: "pill sm br-range", "data-role": "audition-range", onclick: () => void toggleRangeAudition(app) });
  const tabs = (["inst", "fx", "plug", "smp"] as const).map((k) =>
    h("button", {
      class: "pill sm",
      "data-tab": k,
      text: tl(k === "plug" ? "plugins.tab" : `browser.tab.${k}`),
      onclick: () => (browserTab.value = k),
    }),
  );
  const search = h("input", {
    class: "br-search",
    type: "search",
    placeholder: tl("browser.search"),
    "aria-label": tl("browser.search"),
  }) as HTMLInputElement;
  search.addEventListener("input", () => ((query = search.value.trim().toLowerCase()), render()));
  const fileInput = h("input", { type: "file", accept: "audio/*", multiple: true, hidden: true, "data-role": "sample-file" }) as HTMLInputElement;
  fileInput.addEventListener("change", () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = "";
    void importSamples(app, files).then(() => void (browserTab.value = "smp"));
  });
  const importBtn = h("button", { class: "pill sm on", "data-role": "import", text: tl("browser.import"), onclick: () => fileInput.click() });
  const foot = h("div", { class: "br-foot" }, rangeBtn, h("span", { class: "spacer" }), importBtn, fileInput);
  const list = h("div", { class: "br-list" });
  const groups = h(
    "div",
    { class: "br-groups", role: "group" },
    ...(["all", ...PLUGIN_GROUPS] as const).map((k) =>
      h("button", { class: "pill sm", "data-group": k, text: tl(`plugins.group.${k}`), onclick: () => ((group = k), render()) }),
    ),
  );
  /** Said once above the list, so every row keeps its description. */
  const why = h("div", { class: "br-why", role: "status", "data-role": "plugin-why" });
  const pluginFoot = h(
    "div",
    { class: "br-pluginfoot" },
    h("a", { class: "br-link", href: LICENCES_URL, target: "_blank", rel: "noopener", text: tl("plugins.licences") }),
    h("span", { class: "spacer" }),
    h("button", {
      class: "pill sm",
      "data-role": "plugin-open-picker",
      text: tl("plugins.byAddress"),
      onclick: () => {
        app.ui.dock.value = "devices";
        pickerOpen.value = true;
      },
    }),
  );
  el.append(
    h("div", { class: "br-head" }, h("strong", { text: tl("browser.title") }), h("div", { class: "br-tabs" }, ...tabs)),
    search,
    groups,
    targetRow,
    why,
    fxChain,
    list,
    pluginFoot,
    foot,
  );

  // files dropped on the panel are imported
  el.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
  el.addEventListener("drop", (e) => {
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("audio/") || /\.(wav|mp3|ogg|flac|m4a|aac)$/i.test(f.name));
    if (!files.length) return;
    e.preventDefault();
    void importSamples(app, files).then(() => void (browserTab.value = "smp"));
  });

  const done = (msg: string, undo: () => void) => toast(msg, "ok", 6000, { label: tl("browser.undo"), run: undo });
  d.add(installDrop(app, done));
  d.add(mountRangeAudition(app));

  // ---- header state that follows the project: target chip, chain, range button
  d.add(
    effect(() => {
      const t = selTrack();
      chip.replaceChildren();
      if (t) {
        chip.append(
          h("span", { class: "br-dot", style: { background: trackColor(app.project, t.id) } }),
          h("span", { text: t.name }),
          h("span", { class: "br-caret", text: "▾" }),
        );
        chip.title = tl("browser.target.title", { kind: KIND[t.kind] });
      } else {
        chip.append(h("span", { text: tl("browser.target.pick") }), h("span", { class: "br-caret", text: "▾" }));
        chip.title = tl("browser.target.pickTitle");
      }
    }),
  );
  d.add(
    effect(() => {
      const t = selTrack();
      const shown = browserTab.value === "fx";
      fxChain.hidden = !shown;
      fxChain.replaceChildren();
      if (!t || !shown) return;
      fxChain.append(h("span", { class: "br-tlabel", text: tl("browser.chain", { name: t.name }) }));
      if (!t.effects.length) fxChain.append(h("span", { class: "br-tag", text: tl("browser.chainEmpty") }));
      for (const e of t.effects) fxChain.append(h("span", { class: `br-fxchip${e.enabled ? "" : " off"}`, text: effectLabel(e.type) }));
    }),
  );
  d.add(
    effect(() => {
      const on = app.ws.cells.auditioningRange.value !== null;
      const r = auditionRangeOf(app);
      rangeBtn.setAttribute("aria-pressed", String(on));
      rangeBtn.textContent = on ? tl("browser.range.stop") : tl("browser.range.start");
      rangeBtn.title = r ? tl("browser.range.titleOn") : tl("browser.range.titleOff");
      rangeBtn.toggleAttribute("data-idle", !r && !on);
    }),
  );
  const centreOf = (trackId: string | null): number | null => {
    const t = app.project.tracks.find((x) => x.id === trackId);
    if (!t || t.kind !== "midi") return null;
    const pitches = t.clips.flatMap((c) => (c.kind === "midi" ? c.midi.notes.value.map((n) => n.pitch) : [])).sort((a, b) => a - b);
    return pitches.length ? pitches[Math.floor(pitches.length / 2)]! : null;
  };

  const commitInstrument = (preset: InstrumentPreset) => {
    const t = selTrack();
    if (!t || t.kind !== "midi") return;
    const sr = app.ctx.sampleRate;
    app.project.edit(
      tl("browser.inst.undo", { name: presetName(preset) }),
      () =>
        app.project.setTrackSampler(t.id, {
          zones: preset.zones(sr).map((z) => ({
            id: z.id,
            name: z.name,
            audio: { sampleRate: sr, channels: [z.pcm] },
            rootNote: z.rootNote,
            lowNote: z.lowNote,
            highNote: z.highNote,
            volume: z.volume,
            release: z.release,
            ...(z.chokeGroup ? { chokeGroup: z.chokeGroup } : {}),
          })),
        }),
      { author: app.author },
    );
    done(tl("browser.inst.done", { track: t.name, name: presetName(preset) }), () => void app.project.undo());
  };

  const isCurrent = (t: { sampler: { zones: ReadonlyArray<{ id: string; name?: string }> } | null } | null, p: InstrumentPreset) => {
    if (!t?.sampler) return false;
    const zs = p.zones(app.ctx.sampleRate);
    return zs.length === t.sampler.zones.length && zs.every((z) => t.sampler!.zones.some((x) => x.id === z.id && x.name === z.name));
  };

  const item = (cls: string, attrs: Record<string, unknown>, ...kids: Array<Node | string | null>) =>
    h("div", { class: `br-item ${cls}`, ...attrs }, ...kids);

  // One popover at a time: a plug-in's picture, author, licence and source.
  let closeAbout: (() => void) | null = null;
  const showAbout = (anchor: HTMLElement, p: CataloguePlugin) => {
    closeAbout?.();
    const link = (href: string, text: string) => h("a", { class: "br-link", href, target: "_blank", rel: "noopener", text });
    const shot = shotUrl(p);
    const box = h(
      "div",
      { class: "br-about", "data-role": "plugin-about", role: "dialog", "aria-label": tl("plugins.more", { name: p.name }) },
      shot ? h("img", { src: shot, width: "240", height: "150", alt: "" }) : null,
      h("strong", { text: p.name }),
      h("span", { text: about(p) }),
      h("span", { class: "br-note", text: tl("plugins.by", { author: p.author }) }),
      h("div", { class: "br-links" }, link(LICENCES_URL, `${tl("plugins.licence")}: ${p.licence}`), link(p.source, tl("plugins.source"))),
      h("span", { class: "br-note", text: tl(isPort(p) ? "plugins.port" : "plugins.noWarranty") }),
    );
    closeAbout = openPopover(anchor, box, () => {
      closeAbout = null;
      list.querySelector<HTMLElement>(`[data-plugin="${p.slug}"]`)?.focus({ preventScroll: true }); // the row may have been drawn again
    });
    box.querySelector("a")!.focus({ preventScroll: true });
  };
  const pluginRow = (p: CataloguePlugin, t: ReturnType<typeof selTrack>): HTMLElement => {
    const instrument = p.kind === "instrument";
    const place = placeFor(app, p, t);
    const newTrack = place === "new";
    const bad = typeof place === "object" ? tl(place.refused) : null;
    const label = tl(newTrack ? "plugins.newTrack" : instrument ? "browser.inst.swap" : "plugins.add");
    const shot = shotUrl(p);
    const row = item(
      bad ? "incompat" : "",
      {
        "data-plugin": p.slug,
        role: "button",
        tabindex: "0",
        draggable: "true",
        title: tl("plugins.more", { name: p.name }),
        onclick: () => showAbout(row, p),
        onkeydown: (e: KeyboardEvent) => e.key === "Enter" && e.target === row && showAbout(row, p),
        ondragstart: (ev: DragEvent) => {
          setDragging({ kind: "plugin", plugin: p });
          ev.dataTransfer?.setData("text/plain", p.name);
          if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "copy";
        },
      },
      h("span", { class: "br-shot" }, shot ? h("img", { src: shot, alt: "", loading: "lazy", draggable: "false" }) : null),
      h("div", { class: "br-meta" }, h("span", { class: "br-name", text: p.name }), h("span", { class: "br-tag", text: about(p) })),
      h("button", {
        class: "pill sm br-commit",
        "data-role": "add-plugin",
        "data-label": label,
        "data-title":
          bad ??
          tl(newTrack ? "plugins.newTrackTitle" : instrument ? "plugins.swapTitle" : "plugins.addTitle", { name: p.name, track: t?.name ?? "" }),
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          if (e.detail > 1) return; // the second press of a double click would stop it, or add another
          if (adding.value?.slug === p.slug) stopAdding();
          else void addFromCatalogue(app, p, t?.id);
        },
      }),
    );
    return row;
  };

  /** While one plug-in is added its button counts the download and stops it, and the others wait. The rows stay as they are, so a press on one is not lost. */
  const showAdding = () => {
    const busy = adding.value;
    for (const row of Array.from(list.children) as HTMLElement[]) {
      const button = row.querySelector<HTMLButtonElement>('[data-role="add-plugin"]');
      if (!button) continue;
      const mine = busy?.slug === row.dataset.plugin;
      const starting = mine && busy!.percent === null;
      button.disabled = !mine && (busy !== null || row.classList.contains("incompat")); // the pressed one keeps the focus
      button.setAttribute("aria-disabled", String(starting));
      button.textContent = !mine ? button.dataset.label! : starting ? tl("plugins.starting") : `${busy!.percent}% ×`;
      button.title = mine && !starting ? tl("plugins.stop", { name: row.querySelector(".br-name")!.textContent! }) : button.dataset.title!;
    }
  };
  function render() {
    const tab = browserTab.value;
    tabs.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
    groups.querySelectorAll<HTMLElement>("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.group === group)));
    groups.hidden = pluginFoot.hidden = why.hidden = tab !== "plug";
    foot.hidden = tab === "plug";
    fxChain.hidden = tab !== "fx";
    const t = selTrack();
    const key = [tab, group, query].join(" ");
    const top = key === drawn ? list.scrollTop : 0; // another list starts at its top
    drawn = key;
    list.replaceChildren();
    const match = (s: string) => !query || s.toLowerCase().includes(query);

    if (tab === "inst") {
      const bad = !t ? tl("browser.needTrack") : t.kind !== "midi" ? tl("browser.inst.notMidi", { kind: KIND[t.kind] }) : null;
      const centre = centreOf(t?.id ?? null);
      for (const p of INSTRUMENT_PRESETS.filter((x) => match(`${presetName(x)} ${x.tag}`))) {
        const zs = p.zones(app.ctx.sampleRate);
        const info = p.kit
          ? tl("browser.inst.kitInfo", { n: zs.length })
          : tl("browser.inst.rangeInfo", { low: noteLabel(zs[0]!.lowNote), high: noteLabel(zs[0]!.highNote), root: noteLabel(zs[0]!.rootNote) });
        const current = isCurrent(t, p);
        const audition = () => previewPreset(app, p, centre);
        list.append(
          item(
            `${bad ? "incompat" : ""}${current ? " current" : ""}`,
            {
              "data-preset": p.id,
              role: "button",
              tabindex: "0",
              title: tl("browser.inst.previewTitle", { range: centre !== null && !p.kit ? tl("browser.inst.previewRange", { name: t!.name }) : "" }),
              onclick: audition,
            },
            h("button", {
              class: "br-play",
              title: tl("browser.inst.play"),
              "aria-label": tl("browser.inst.playAria", { name: presetName(p) }),
              text: "▶",
              onclick: (e: Event) => (e.stopPropagation(), audition()),
            }),
            h(
              "div",
              { class: "br-meta" },
              h("span", { class: "br-name", text: presetName(p) }),
              h("span", { class: "br-tag", text: bad ?? `${p.tag} · ${info}` }),
            ),
            current
              ? h("span", { class: "br-badge", "data-role": "in-use", text: tl("browser.inUse") })
              : h("button", {
                  class: "pill sm br-commit",
                  "data-role": "swap",
                  text: tl("browser.inst.swap"),
                  disabled: bad ? true : null,
                  title: bad ?? tl("browser.inst.swapTitle", { track: t!.name, name: presetName(p) }),
                  onclick: (e: Event) => (e.stopPropagation(), commitInstrument(p)),
                }),
          ),
        );
      }
    } else if (tab === "plug") {
      const all = offered.value;
      const rows = (all?.plugins ?? []).filter((p) => (group === "all" || p.group === group) && match(`${p.name} ${p.author} ${about(p)}`));
      list.append(...rows.map((p) => pluginRow(p, t)));
      const refused = rows.map((p) => placeFor(app, p, t)).find((place) => typeof place === "object");
      why.textContent = refused ? tl(refused.refused) : "";
      if (all && !rows.length) list.append(h("div", { class: "br-empty", "data-role": "empty", text: tl(all.problem ?? "plugins.none") }));
      list.scrollTop = top; // the list is drawn again when the track changes
      untracked(showAdding);
    } else if (tab === "fx") {
      const bad = t ? null : tl("browser.needTrack");
      for (const e of EFFECT_TYPES.filter((x) => match(`${x.label} ${x.en}`))) {
        const add = () => {
          const tt = selTrack();
          if (!tt) return;
          addEffect(app, tt.id, e.type);
          done(tl("browser.fx.done", { effect: e.label, track: tt.name }), () => void app.project.undo());
        };
        list.append(
          item(
            bad ? "incompat" : "",
            {
              "data-effect": e.type,
              draggable: "true",
              title: tl("browser.fx.title"),
              ondragstart: (ev: DragEvent) => {
                setDragging({ kind: "effect", type: e.type });
                ev.dataTransfer?.setData("text/plain", e.label);
                if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "copy";
              },
            },
            h("span", { class: "br-fxicon", text: "fx" }),
            h("div", { class: "br-meta" }, h("span", { class: "br-name", text: e.label }), h("span", { class: "br-tag", text: bad ?? e.en })),
            h("button", {
              class: "pill sm br-commit",
              "data-role": "add",
              text: tl("browser.fx.add"),
              disabled: bad ? true : null,
              title: bad ?? tl("browser.fx.addTitle", { track: t!.name }),
              onclick: add,
            }),
          ),
        );
      }
    } else {
      const state = lib.state.value;
      const bad = !t ? tl("browser.needTrack") : t.kind !== "audio" ? tl("browser.smp.notAudio", { kind: KIND[t.kind] }) : null;
      const rows = state.rows.filter((r) => match(r.name));
      if (!state.rows.length) list.append(h("div", { class: "br-empty", "data-role": "empty", text: tl("browser.smp.empty") }));
      for (const r of rows) {
        const playing = state.previewId === r.id && state.previewPlaying;
        const ready = r.status === "ready";
        const place = () => {
          const tt = selTrack();
          if (!tt || tt.kind !== "audio") return;
          const at = app.project.tempoMap.secondsToBeat(app.ws.position);
          if (placeSample(app, r.id, tt.id))
            done(tl("browser.smp.placed", { name: r.name, track: tt.name, beat: at.toFixed(1) }), () => void app.project.undo());
        };
        list.append(
          item(
            ready && bad ? "incompat" : "",
            {
              "data-sample": r.id,
              draggable: ready ? "true" : null,
              title: ready ? tl("browser.smp.title") : "",
              ondragstart: (ev: DragEvent) => {
                setDragging({ kind: "sample", id: r.id, name: r.name });
                ev.dataTransfer?.setData("text/plain", r.name);
                if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "copy";
              },
            },
            h("button", {
              class: "br-play",
              "data-role": "sample-play",
              "aria-label": tl(playing ? "browser.smp.stopAria" : "browser.smp.playAria", { name: r.name }),
              text: playing ? "■" : "▶",
              disabled: ready ? null : true,
              onclick: () =>
                playing
                  ? lib.stopPreview()
                  : void lib.preview(r.id).catch((err) => toast(tl("browser.smp.previewFailed", { error: String(err) }), "error")),
            }),
            h(
              "div",
              { class: "br-meta" },
              h("span", { class: "br-name", text: r.name }),
              h("span", {
                class: `br-tag${r.status === "error" ? " bad" : ""}`,
                text:
                  r.status === "loading"
                    ? tl("browser.smp.loading")
                    : r.status === "error"
                      ? (r.error ?? tl("browser.smp.unreadable"))
                      : (ready && bad) || tl("browser.smp.seconds", { s: (r.duration ?? 0).toFixed(2) }),
              }),
            ),
            h("button", {
              class: "pill sm br-commit",
              "data-role": "place",
              text: tl("browser.smp.place"),
              disabled: ready && !bad ? null : true,
              title: bad ?? tl("browser.smp.placeTitle"),
              onclick: place,
            }),
            h("button", {
              class: "icon-btn sm br-x",
              "data-role": "remove",
              "aria-label": tl("browser.smp.removeAria", { name: r.name }),
              title: tl("browser.smp.removeTitle"),
              text: "×",
              onclick: () => lib.remove(r.id),
            }),
          ),
        );
      }
    }
  }
  d.add(effect(() => void (browserTab.value === "plug" && loadCatalogue())));
  d.add(effect(showAdding));
  // What the plug-in rows show of the track. Its devices are new objects whenever a plug-in's state is read, and rows drawn again lose a press.
  const plugTarget = computed(() => {
    const t = selTrack();
    return t ? [t.id, t.kind, t.name, ...t.devices.map((x) => x.id)].join(" ") : "";
  });
  // the list follows what it depends on: the target, its instrument, sample rows and preview state
  d.add(
    effect(() => {
      if (browserTab.value === "plug") {
        void plugTarget();
        void offered.value;
        return untracked(render);
      }
      void selTrack();
      void app.project.tracks.map((t) => `${t.id}${t.sampler?.zones.map((z) => z.id + z.name).join()}${t.kind}`);
      void lib.state.value;
      render();
    }),
  );

  return () => {
    closeMenu?.();
    closeAbout?.();
    lib.stopPreview();
    d.run();
    el.remove();
  };
}
