// Sidechain on the effect cards: the read-only trigger row (the source is set on the source track's mixer strip), the jump to the mixer and the gain-reduction meter.
import { effect } from "@audiorective/core";
import type { EffectSlot, SidechainTap } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";

type Disposer = ReturnType<typeof disposer>;

export const tapLabel = (tap: SidechainTap): string => t(tap === "pre-fader" ? "key.tap.pre" : "key.tap.post");

/** What the person calls an insert's extra input: a compressor's is its external trigger, the others' the sidechain; any other input keeps its name. */
export function inputName(slot: EffectSlot, jack: string): string {
  if (jack !== "sidechain") return jack;
  return slot.type === "compressor" ? t("key.input.external") : t("key.input.sidechain");
}

/** The extra inputs an insert shows: the live ones, the ones its song names, and the kinds that always have one. */
export function slotJacks(app: App, trackId: string, slot: EffectSlot): string[] {
  const jacks = new Set<string>(app.ws.sidechainInputs(trackId, slot.id));
  for (const jack of Object.keys(slot.sidechain ?? {})) jacks.add(jack);
  if (slot.type === "compressor" || (slot.type === "custom" && slot.effect === "ducker")) jacks.add("sidechain");
  return [...jacks];
}

/** Switch to the mixer and pulse the strip of `trackId` (the source track of a key), or say where to set a key that has no source yet. */
export function goToMixer(app: App, trackId: string | null, onNone?: () => void): void {
  app.ui.view.value = "mixer";
  if (!trackId) {
    onNone?.();
    return;
  }
  let tries = 0;
  const pulse = () => {
    const strip = document.querySelector<HTMLElement>(`.mx-strip[data-track-id="${CSS.escape(trackId)}"]`);
    if (!strip) {
      if (tries++ < 20) requestAnimationFrame(pulse);
      return;
    }
    strip.scrollIntoView({ block: "nearest", inline: "center" });
    strip.classList.remove("pulse");
    void strip.offsetWidth;
    strip.classList.add("pulse");
    setTimeout(() => strip.classList.remove("pulse"), 1000);
  };
  requestAnimationFrame(pulse);
}

/**
 * The trigger rows of one insert and the state pill for its header. Read-only: the source and its tap are set on the source track's mixer strip. Rebuilt as the song, the live insert and the
 * deleted/kept state of its source change.
 */
export function keySection(app: App, trackId: string, slotId: string, d: Disposer): { el: HTMLElement; stat: HTMLElement } {
  const el = h("div", { class: "kx", "data-role": "key-section" });
  const stat = h("span", { class: "kx-stat", "data-role": "key-stat" });
  d.add(
    effect(() => {
      void app.project.cells.revision.value;
      void app.ws.cells.warnings.value;
      const track = app.project.tracks.find((x) => x.id === trackId);
      const slot = track?.effects.find((x) => x.id === slotId);
      if (!slot) return;
      const rows: HTMLElement[] = [];
      let state: "ok" | "none" | "dangling" = "none";
      for (const jack of slotJacks(app, trackId, slot)) {
        const source = slot.sidechain?.[jack];
        const input = inputName(slot, jack);
        const sourceTrack = source && app.project.tracks.find((x) => x.id === source.trackId);
        const slotName = `${track!.name} · ${slotLabelText(slot)}`;
        if (jack === "sidechain" || state === "none") state = !source ? "none" : sourceTrack ? "ok" : "dangling";
        if (!source) {
          const none = slot.type === "compressor" ? t("key.chip.internal") : t("key.chip.unset");
          rows.push(
            h(
              "div",
              { class: "kx-row", "data-jack": jack, "data-state": "none" },
              h("span", { class: "kx-label", text: input }),
              h("span", { class: "kx-chip none", text: none }),
              h("button", {
                class: "kx-go",
                text: t("key.goMixer"),
                title: t("key.goMixer.none"),
                onclick: () => goToMixer(app, null, () => noteNone(app, slotName)),
              }),
            ),
            h("span", { class: "kx-hint", text: t("key.hint.none", { slot: slotName }) }),
          );
        } else if (sourceTrack) {
          rows.push(
            h(
              "div",
              { class: "kx-row", "data-jack": jack, "data-state": "ok" },
              h("span", { class: "kx-label", text: input }),
              h(
                "span",
                { class: "kx-chip", title: t("key.chip.title", { name: sourceTrack.name }) },
                `${sourceTrack.name} `,
                h("small", {}, tapLabel(source.tap)),
              ),
              h("button", {
                class: "kx-go",
                text: t("key.goMixer"),
                title: t("key.goMixer.source", { name: sourceTrack.name }),
                onclick: () => goToMixer(app, sourceTrack.id),
              }),
            ),
            h("span", { class: "kx-hint", text: t("key.hint.ok", { name: sourceTrack.name, tap: tapLabel(source.tap) }) }),
          );
        } else {
          rows.push(
            h(
              "div",
              { class: "kx-row", "data-jack": jack, "data-state": "dangling" },
              h("span", { class: "kx-label", text: input }),
              h("span", { class: "kx-chip warn", text: t("key.chip.gone") }),
            ),
            h(
              "div",
              { class: "kx-warn", role: "alert", "data-role": "key-warning" },
              h("b", {}, source.label ? t("key.warn.titleNamed", { name: source.label }) : t("key.warn.title")),
              h("span", {}, t("key.warn.body", { effect: slotLabelText(slot), slot: slotName })),
              h(
                "div",
                { class: "kx-act" },
                h("button", { class: "pill sm", "data-role": "key-undo", text: t("key.warn.undo"), onclick: () => void app.project.undo() }),
                h("button", {
                  class: "pill sm",
                  "data-role": "key-clear",
                  text: t("key.warn.clear"),
                  onclick: () =>
                    app.project.edit(
                      t("key.undo.clear", { slot: slotName, input }),
                      () => app.project.setEffectSidechain(trackId, slotId, jack, null),
                      {
                        author: app.author,
                      },
                    ),
                }),
              ),
            ),
          );
        }
      }
      el.replaceChildren(...rows);
      stat.className = `kx-stat ${state === "ok" ? "ok" : state === "dangling" ? "warn" : ""}`;
      stat.textContent =
        rows.length === 0
          ? ""
          : state === "ok"
            ? t("key.stat.active")
            : state === "dangling"
              ? t("key.stat.paused")
              : slot.type === "compressor"
                ? t("key.stat.internal")
                : t("key.stat.idle");
      stat.hidden = rows.length === 0;
    }),
  );
  return { el, stat };
}

/** A Workspace warning in the current language: a sidechain one is rebuilt from the structured problem (the library's sentence is English); any other keeps its text. */
export function warningText(app: App, entry: { code: string; message: string }): string {
  if (entry.code !== "sidechain.source-missing" && entry.code !== "sidechain.input-missing") return entry.message;
  const problem = app.ws.sidechainProblems().find((p) => p.message === entry.message);
  const track = problem && app.project.tracks.find((x) => x.id === problem.trackId);
  const slot = track?.effects.find((x) => x.id === problem!.slotId);
  if (!problem || !track || !slot) return entry.message;
  const name = problem.source.label ?? app.project.tracks.find((x) => x.id === problem.source.trackId)?.name ?? t("key.warning.unnamed");
  const params = { slot: `${track.name} · ${slotLabelText(slot)}`, input: inputName(slot, problem.jack), name };
  return t(problem.reason === "source-missing" ? "key.warning.sourceMissing" : "key.warning.inputMissing", params);
}

function slotLabelText(slot: EffectSlot): string {
  return slot.type === "custom"
    ? slot.effect === "ducker"
      ? t("devices.fx.ducker")
      : slot.effect
    : slot.type === "compressor"
      ? t("devices.fx.compressor")
      : slot.type;
}

function noteNone(app: App, slotName: string): void {
  void app;
  void import("../../io/toast").then(({ toast }) => toast(t("key.goMixer.noSource", { slot: slotName }), "info"));
}

const NS = "http://www.w3.org/2000/svg";
const DEPTH_SHOWN = 18;

/** The gain-reduction meter of a dynamics insert: a bar and a short history, both from the live effect's `reduction` (never simulated). `idle()` greys it while nothing keys the insert. */
export function reductionMeter(app: App, trackId: string, slotId: string, d: Disposer, idle: () => boolean): HTMLElement {
  const value = h("b", { "data-role": "gr-value", text: "0.0 dB" });
  const fill = h("i", { "data-role": "gr-fill" });
  const path = document.createElementNS(NS, "path");
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 120 30");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("class", "kx-hist");
  svg.setAttribute("aria-hidden", "true");
  svg.append(path);
  const root = h(
    "div",
    { class: "kx-gr", "data-role": "gain-reduction" },
    h("div", { class: "kx-gr-top" }, h("span", { text: t("key.gr") }), value),
    h("div", { class: "kx-gr-bar" }, fill),
    svg,
  );
  const history = new Array<number>(120).fill(0);
  let raf = 0;
  const tick = () => {
    const raw = app.ws.insertReduction(trackId, slotId);
    const db = raw === undefined ? 0 : Number.isFinite(raw) ? Math.min(0, raw) : -DEPTH_SHOWN;
    history.push(db);
    history.shift();
    value.textContent = `${db <= -0.05 ? "−" : ""}${Math.abs(db).toFixed(1)} dB`;
    fill.style.width = `${Math.min(1, -db / DEPTH_SHOWN) * 100}%`;
    path.setAttribute("d", history.map((v, i) => `${i ? "L" : "M"}${i} ${(1 + Math.min(1, -v / DEPTH_SHOWN) * 28).toFixed(1)}`).join(""));
    root.classList.toggle("off", idle());
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  d.add(() => cancelAnimationFrame(raf));
  return root;
}
