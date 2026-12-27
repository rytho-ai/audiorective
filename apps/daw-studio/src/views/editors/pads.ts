// The Pads dock tab: a MIDI track's saved sampler drawn as pads. Each pad is one sampler zone (its key, sample and choke group are
// saved in the project); the pattern below is the step grid over a MIDI clip of the same track. Pads answer the pointer, the computer
// keys shown on them and the MIDI note of their key. See views/editors/rhythm.ts for the model.
import { effect, untracked } from "@audiorective/core";
import { selectionFor } from "@audiorective/daw/selection";
import { instrumentDevice, type MidiClip, type ProjectTrack } from "@audiorective/daw/project";
import { mountPadGrid } from "@audiorective/widgets";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { importSamples, sampleLibrary } from "../audition/library";
import { noteName } from "./music-theory";
import {
  assignSample,
  CHOKE_GROUPS,
  createKit,
  hitPad,
  installPadMidi,
  lastHit,
  PAD_KEYS,
  padTrack,
  padTrackId,
  padZones,
  setChokeGroup,
} from "./rhythm";
import { buildGrid } from "./step-grid";
import "./editors.css";

const midiClips = (track: ProjectTrack): MidiClip[] => track.clips.filter((c): c is MidiClip => c.kind === "midi").sort((a, b) => a.time - b.time);

export function mountPads(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const project = app.project;
  const lib = sampleLibrary(app);
  const sel = selectionFor(project);
  installPadMidi(app);

  const host = h("div", { class: "sg pads", "data-role": "pads" });
  root.append(host);
  d.add(() => host.remove());

  // ---- header: title, track menu, import
  const file = h("input", { type: "file", accept: "audio/*", multiple: "", hidden: "", "data-role": "pads-file" });
  file.addEventListener("change", () => {
    void importSamples(app, Array.from(file.files ?? []));
    file.value = "";
  });
  const importBtn = h("button", { class: "pill sm", "data-role": "pads-import", text: t("pads.import"), onclick: () => file.click() });
  const trackSelect = h("select", { "aria-label": t("pads.track"), "data-role": "pads-track", title: t("pads.track.tip") }) as HTMLSelectElement;
  trackSelect.addEventListener("change", () => (padTrackId(app).value = trackSelect.value));
  const header = h(
    "div",
    { class: "sg-header" },
    h("strong", { class: "sg-track" }, t("pads.title")),
    trackSelect,
    h("span", { class: "spacer" }),
    importBtn,
    file,
  );
  const body = h("div", { class: "pads-body" });
  host.append(header, body);

  // the Pads follow the track selected in the arrangement (a later choice in the menu stands until the selection moves)
  let first = true;
  d.add(
    effect(() => {
      const id = app.ui.selectedTrackId.value;
      untracked(() => {
        if (first) return void (first = false);
        if (project.tracks.some((tr) => tr.id === id && tr.kind === "midi")) padTrackId(app).value = id;
      });
    }),
  );

  // ---- rebuilt when the track, its pads (key / name / group / sample) or the project's tracks change
  let current: (() => void) | null = null;
  let currentSig = "";
  d.add(
    effect(() => {
      void project.cells.revision.value;
      void padTrackId(app).value;
      void sel.state.value.openClipId;
      const track = untracked(() => padTrack(app));
      const zones = padZones(track);
      const sig = JSON.stringify([
        project.tracks.filter((tr) => tr.kind === "midi").map((tr) => [tr.id, tr.name]),
        track?.id,
        zones.map((z) => [z.id, z.name, z.lowNote, z.highNote, z.chokeGroup ?? "", z.audio.channels[0]?.length ?? 0]),
        (track && instrumentDevice(track)?.id) ?? "",
        untracked(() => patternClip(track)?.id ?? ""),
        track ? midiClips(track).map((c) => [c.id, c.time, c.duration, c.sourceOffset]) : [],
      ]);
      if (sig === currentSig) return;
      currentSig = sig;
      current?.();
      current = null;
      body.replaceChildren();
      untracked(() => (current = build(track)));
    }),
  );
  d.add(() => current?.());

  /** The clip the pattern edits: the open clip when it belongs to the pad track, else the track's first MIDI clip. */
  function patternClip(track: ProjectTrack | null): MidiClip | null {
    if (!track) return null;
    const clips = midiClips(track);
    const open = sel.state.value.openClipId;
    return clips.find((c) => c.id === open) ?? clips[0] ?? null;
  }

  function build(track: ProjectTrack | null): () => void {
    const bd = disposer();
    const mine = project.tracks.filter((tr) => tr.kind === "midi");
    trackSelect.replaceChildren(...mine.map((tr) => new Option(tr.name, tr.id)));
    trackSelect.disabled = mine.length === 0;
    if (track) trackSelect.value = track.id;

    const message = (text: string, ...extra: Array<HTMLElement | null>) => {
      const el = h("div", { class: "ed-empty", "data-role": "pads-empty" }, h("div", { class: "ed-empty-body" }, h("span", {}, text), ...extra));
      body.append(el);
      bd.add(() => el.remove());
    };
    if (!track) {
      message(t("pads.noTrack"));
      return () => bd.run();
    }
    const zones = padZones(track);
    if (!zones.length) {
      message(
        t("pads.noKit", { track: track.name }),
        h("button", { class: "pill sm on", "data-role": "pads-create-kit", text: t("pads.createKit"), onclick: () => createKit(app, track.id) }),
      );
      return () => bd.run();
    }

    // ---- the pad bank: a pad per zone, each with its sample and choke group
    const bank = h("div", { class: "pads-bank" });
    const padHost = h("div", { class: "pads-pads" });
    const menus = h("div", { class: "pads-menus" });
    const hint = h("div", { class: "pads-hint", "data-role": "pads-hint" });
    bank.append(padHost, menus);
    const gridHost = h("div", { class: "sg pads-grid" });
    body.append(bank, hint, gridHost);
    bd.add(() => [bank, hint, gridHost].forEach((el) => el.remove()));
    hint.textContent = instrumentDevice(track) ? t("pads.plugin") : t("pads.hint");

    const keyOf = (i: number) => PAD_KEYS[i];
    const ids = new Map(zones.map((z) => [z.id, z]));
    const pads = mountPadGrid(padHost, {
      pads: zones.map((z, i) => ({ id: z.id, label: z.name?.trim() || noteName(z.lowNote), key: keyOf(i) })),
      press: (id) => void hitPad(app, track.id, ids.get(id)!.lowNote),
    });
    bd.add(() => pads.dispose());
    zones.forEach((z, i) => {
      const el = padHost.querySelector<HTMLElement>(`[data-pad-id="${CSS.escape(z.id)}"]`)!;
      el.dataset.group = z.chokeGroup ?? "";
      el.dataset.note = String(z.lowNote);
      el.title = `${z.name ?? ""} · ${noteName(z.lowNote)}${keyOf(i) ? ` · ${keyOf(i)!.toUpperCase()}` : ""}${z.chokeGroup ? ` · ${t("pads.group", { group: z.chokeGroup })}` : ""}`;
      if (keyOf(i)) el.append(h("span", { class: "pad-key", "aria-hidden": "true" }, keyOf(i)!.toUpperCase()));
      el.append(h("span", { class: "pad-note", "aria-hidden": "true" }, noteName(z.lowNote)));
    });

    // a hit lights the pad mint for a moment (a manual hit, a key, or MIDI)
    let timer = 0;
    bd.add(
      effect(() => {
        const hit = lastHit.value;
        untracked(() => {
          if (!hit || hit.trackId !== track.id) return;
          const el = zones.find((z) => hit.note >= z.lowNote && hit.note <= z.highNote);
          const pad = el && padHost.querySelector<HTMLElement>(`[data-pad-id="${CSS.escape(el.id)}"]`);
          if (!pad) return;
          pad.dataset.sounding = "true";
          window.clearTimeout(timer);
          timer = window.setTimeout(
            () => padHost.querySelectorAll<HTMLElement>("[data-sounding]").forEach((p) => (p.dataset.sounding = "false")),
            160,
          );
        });
      }),
    );
    bd.add(() => window.clearTimeout(timer));

    // each pad's menus: sample (a ready library sample replaces the pad's audio) and choke group
    const sampleSelects: HTMLSelectElement[] = [];
    for (const z of zones) {
      const sample = h("select", {
        "aria-label": t("pads.assign", { pad: z.name ?? z.id }),
        "data-role": "pad-sample",
        "data-pad": z.id,
      }) as HTMLSelectElement;
      sample.addEventListener("change", () => {
        const id = sample.value;
        sample.value = "";
        if (!id) return;
        try {
          assignSample(app, track.id, z.id, id);
        } catch (error) {
          toast(t("pads.assignFailed", { error: error instanceof Error ? error.message : String(error) }), "error", 5000);
        }
      });
      sampleSelects.push(sample);
      const groups = [...new Set<string>([...CHOKE_GROUPS, ...(z.chokeGroup ? [z.chokeGroup] : [])])];
      const choke = h(
        "select",
        { "aria-label": t("pads.choke", { pad: z.name ?? z.id }), "data-role": "pad-choke", "data-pad": z.id, title: t("pads.choke.tip") },
        new Option(t("pads.choke.none"), ""),
        ...groups.map((g) => new Option(t("pads.group", { group: g }), g)),
      ) as HTMLSelectElement;
      choke.value = z.chokeGroup ?? "";
      choke.addEventListener("change", () => setChokeGroup(app, track.id, z.id, choke.value));
      menus.append(h("div", { class: "pads-menu", "data-group": z.chokeGroup ?? "" }, sample, choke));
    }
    // the sample menus list the library's ready samples; the first entry is the pad's own sound
    bd.add(
      effect(() => {
        const ready = lib.state.value.rows.filter(({ status }) => status === "ready");
        untracked(() => {
          sampleSelects.forEach((select, i) => {
            select.replaceChildren(
              new Option(zones[i]!.name?.trim() || t("pads.sample.current"), ""),
              ...ready.map(({ name, id }) => new Option(name, id)),
            );
            select.value = "";
            select.title = ready.length ? t("pads.sample.tip") : t("pads.noSamples");
          });
          hint.dataset.empty = String(ready.length === 0);
          hint.textContent = `${instrumentDevice(track) ? t("pads.plugin") : t("pads.hint")}${ready.length ? "" : ` ${t("pads.noSamples")}`}`;
        });
      }),
    );

    // ---- the pattern: the step grid over a MIDI clip of this track
    const clip = patternClip(track);
    if (clip) {
      bd.add(buildGrid(gridHost, app, { clip, track }));
    } else {
      const el = h(
        "div",
        { class: "ed-empty" },
        h(
          "div",
          { class: "ed-empty-body" },
          h("span", {}, t("pads.noPattern")),
          h("button", {
            class: "pill sm on",
            "data-role": "pads-create-pattern",
            text: t("pads.createPattern"),
            onclick: () => {
              let id = "";
              const beat = Math.max(0, Math.floor(project.tempoMap.secondsToBeat(app.ws.position) / 4) * 4);
              project.edit(
                t("pads.undo.pattern"),
                () => void (id = project.addMidiClip(track.id, { duration: 4, notes: [] }, beat, { name: track.name }).id),
                {
                  author: app.author,
                },
              );
              sel.openClip(id);
            },
          }),
        ),
      );
      gridHost.append(el);
      bd.add(() => el.remove());
    }
    return () => bd.run();
  }
  return () => d.run();
}
