// The Pads dock tab: the session's pad bank (views/editors/rhythm.ts) drawn as hit pads with a sample menu each, and its
// pattern as a step grid. Pads answer the pointer, the keys A S D F while the grid has focus, and MIDI notes 36-39.
import { effect, untracked } from "@audiorective/core";
import { mountPadGrid, mountStepGrid } from "@audiorective/widgets";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { importSamples, sampleLibrary } from "../audition/library";
import { PAD_FIRST_NOTE, PAD_LANES, rhythm } from "./rhythm";
import "./editors.css";

export function mountPads(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const engine = rhythm(app);
  const lib = sampleLibrary(app);
  const laneName = (id: string) => {
    const lane = PAD_LANES.find((l) => l.id === id);
    return lane ? t(lane.label) : id;
  };

  const host = h("div", { class: "sg pads", "data-role": "pads" });
  root.append(host);
  d.add(() => host.remove());

  // ---- header: title, import, start / stop the pattern
  const file = h("input", { type: "file", accept: "audio/*", multiple: "", hidden: "", "data-role": "pads-file" });
  file.addEventListener("change", () => {
    void importSamples(app, Array.from(file.files ?? []));
    file.value = "";
  });
  const importBtn = h("button", { class: "pill sm", "data-role": "pads-import", text: t("pads.import"), onclick: () => file.click() });
  const toggle = h("button", { class: "pill sm", "data-role": "pads-toggle", "aria-pressed": "false" });
  toggle.addEventListener("click", () => void engine.setEnabled(!engine.enabled.value));
  d.add(
    effect(() => {
      const on = engine.enabled.value;
      toggle.textContent = on ? t("pads.stop") : t("pads.start");
      toggle.title = on ? t("pads.stop.tip") : t("pads.start.tip");
      toggle.setAttribute("aria-pressed", String(on));
      toggle.classList.toggle("on", on);
    }),
  );
  const header = h(
    "div",
    { class: "sg-header" },
    h("strong", { class: "sg-track" }, t("pads.title")),
    h("span", { class: "pads-note" }, t("pads.sessionOnly")),
    h("span", { class: "spacer" }),
    importBtn,
    file,
    toggle,
  );

  // ---- the pad rack: one pad and one sample menu per lane
  const rack = h("div", { class: "pads-rack" });
  const hint = h("div", { class: "pads-hint" }, t("pads.hint", { from: PAD_FIRST_NOTE, to: PAD_FIRST_NOTE + PAD_LANES.length - 1 }));
  const padHost = h("div", { class: "pads-pads" });
  const menus = h("div", { class: "pads-menus" });
  const selects = PAD_LANES.map((lane) => {
    const select = h("select", { "aria-label": t("pads.assign", { pad: laneName(lane.id) }), "data-role": "pad-sample", "data-pad": lane.id });
    select.addEventListener("change", () => {
      const before = engine.assigned.value[lane.id]?.id ?? "";
      try {
        engine.assign(lane.id, select.value || null);
      } catch (error) {
        select.value = before;
        toast(t("pads.assignFailed", { error: error instanceof Error ? error.message : String(error) }), "error", 5000);
      }
    });
    menus.append(h("label", { class: "pads-menu", "data-group": lane.group ?? "" }, h("span", {}, laneName(lane.id)), select));
    return select;
  });
  rack.append(padHost, menus);
  const pads = mountPadGrid(padHost, {
    pads: PAD_LANES.map((lane) => ({ id: lane.id, label: laneName(lane.id), key: lane.key })),
    press: (id) => engine.hit(id),
  });
  d.add(() => pads.dispose());
  padHost.querySelectorAll<HTMLElement>("[data-pad-id]").forEach((el) => {
    const lane = PAD_LANES.find((l) => l.id === el.dataset.padId)!;
    el.dataset.group = lane.group ?? "";
    el.title = `${laneName(lane.id)} · ${lane.key.toUpperCase()}${lane.group ? ` · ${t("pads.group", { group: lane.group })}` : ""}`;
    const key = h("span", { class: "pad-key", "aria-hidden": "true" }, lane.key.toUpperCase());
    el.append(key);
  });
  // a sounding pad lights mint (the bank reports which pads have a voice)
  d.add(
    effect(() => {
      const playing = engine.bank.cells.playing.value;
      untracked(() =>
        padHost.querySelectorAll<HTMLElement>("[data-pad-id]").forEach((el) => (el.dataset.sounding = String(playing.includes(el.dataset.padId!)))),
      );
    }),
  );
  // the sample menus follow the library: ready samples are choices, the chosen one stays listed even after it was removed
  d.add(
    effect(() => {
      const ready = lib.state.value.rows.filter(({ status }) => status === "ready");
      const chosen = engine.assigned.value;
      untracked(() =>
        selects.forEach((select, i) => {
          const mine = chosen[PAD_LANES[i]!.id];
          select.replaceChildren(new Option(t("pads.builtin"), ""), ...ready.map(({ name, id }) => new Option(name, id)));
          if (mine && !ready.some(({ id }) => id === mine.id)) select.append(new Option(mine.name, mine.id));
          select.value = mine?.id ?? "";
        }),
      );
    }),
  );
  d.add(
    effect(() => {
      const none = lib.state.value.rows.length === 0;
      hint.dataset.empty = String(none);
      hint.textContent = none
        ? `${t("pads.hint", { from: PAD_FIRST_NOTE, to: PAD_FIRST_NOTE + PAD_LANES.length - 1 })} ${t("pads.noSamples")}`
        : t("pads.hint", { from: PAD_FIRST_NOTE, to: PAD_FIRST_NOTE + PAD_LANES.length - 1 });
    }),
  );

  // ---- the pattern
  const gridHost = h("div", { class: "pads-grid" });
  host.append(header, rack, hint, gridHost);
  const grid = mountStepGrid(gridHost, {
    sequencer: engine.sequence,
    laneLabel: laneName,
    formatStep: (label: string, step: number) => t("pads.step", { label, n: step + 1 }),
    labels: {
      grid: t("pads.grid"),
      velocity: t("pads.grid.velocity"),
      offset: t("pads.grid.offset"),
      length: t("pads.grid.length"),
      repeat: t("pads.grid.repeat"),
      pitch: t("pads.grid.pitch"),
      chance: t("pads.grid.chance"),
      fold: t("pads.grid.fold"),
      mute: t("pads.grid.mute"),
      solo: t("pads.grid.solo"),
      steps: t("pads.grid.steps"),
      rate: t("pads.grid.rate"),
      direction: t("pads.grid.direction"),
      swing: t("pads.grid.swing"),
      dir: t("pads.grid.dir"),
    },
  });
  d.add(() => grid.dispose());
  return () => d.run();
}
