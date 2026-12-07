// Sidechain on a mixer strip (the source track's side): the targets it triggers, each with its tap, and the menu that adds one.
import { effect } from "@audiorective/core";
import type { EffectSlot, ProjectTrack, SidechainTap } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { openInsert, slotLabel } from "../devices/effects";
import { inputName, slotJacks, tapLabel } from "../devices/sidechain";

type Disposer = ReturnType<typeof disposer>;

/** A short insert name for a strip row. */
export const shortSlotName = (slot: EffectSlot): string =>
  slot.type === "compressor"
    ? t("mixer.insert.compShort")
    : slot.type === "custom" && slot.effect === "ducker"
      ? t("mixer.insert.duckShort")
      : slotLabel(slot);

interface Target {
  track: ProjectTrack;
  slot: EffectSlot;
  jack: string;
  tap: SidechainTap;
}

/** Every insert input fed from `sourceId`. */
function targetsOf(app: App, sourceId: string): Target[] {
  const out: Target[] = [];
  for (const track of app.project.tracks)
    for (const slot of track.effects)
      for (const [jack, source] of Object.entries(slot.sidechain ?? {}))
        if (source.trackId === sourceId) out.push({ track, slot, jack, tap: source.tap });
  return out;
}

/** The sentence for a refused source: the tracks on the loop in signal order. */
function loopSentence(app: App, loop: readonly string[]): string {
  const name = (id: string) => app.project.tracks.find((x) => x.id === id)?.name ?? id;
  const path = [...loop, loop[0]!].map(name).join(" → ");
  return t("mixer.sc.loop", { path }) + (loop.length === 1 ? t("mixer.sc.loopSelf") : "");
}

function setSource(app: App, target: { trackId: string; slot: EffectSlot; jack: string }, sourceId: string | null, tap: SidechainTap): void {
  const { trackId, slot, jack } = target;
  const owner = app.project.tracks.find((x) => x.id === trackId)!;
  const slotName = `${owner.name} · ${slotLabel(slot)}`;
  const input = inputName(slot, jack);
  const source = sourceId ? app.project.tracks.find((x) => x.id === sourceId) : undefined;
  try {
    app.project.edit(
      source ? t("mixer.sc.undo.set", { slot: slotName, input, source: source.name }) : t("mixer.sc.undo.clear", { slot: slotName, input }),
      () => app.project.setEffectSidechain(trackId, slot.id, jack, sourceId ? { trackId: sourceId, tap } : null),
      { author: app.author },
    );
  } catch (error) {
    toast(String(error instanceof Error ? error.message : error), "error");
    return;
  }
  if (source) toast(t("mixer.sc.toast", { source: source.name, slot: slotName, tap: tapLabel(tap) }), "ok");
}

function setTap(app: App, target: Target, sourceId: string, tap: SidechainTap): void {
  if (target.tap === tap) return;
  const slotName = `${target.track.name} · ${slotLabel(target.slot)}`;
  app.project.edit(
    t("mixer.sc.undo.tap", { slot: slotName, tap: tapLabel(tap) }),
    () => app.project.setEffectSidechain(target.track.id, target.slot.id, target.jack, { trackId: sourceId, tap }),
    { author: app.author },
  );
}

/** The menu of every insert input of every track that `sourceId` could trigger, a looping one disabled with the path as the reason. */
function openTargetMenu(app: App, anchor: HTMLElement, sourceId: string): void {
  document.querySelectorAll(".sc-menu").forEach((m) => m.remove());
  const source = app.project.tracks.find((x) => x.id === sourceId)!;
  const menu = h(
    "div",
    { class: "sc-menu", role: "menu", "data-role": "sc-menu" },
    h("div", { class: "mh", text: t("mixer.sc.menuHead", { name: source.name }) }),
  );
  for (const track of app.project.tracks) {
    for (const slot of track.effects) {
      for (const jack of slotJacks(app, track.id, slot)) {
        const refusal = app.project.sidechainSources(track.id, slot.id, jack).refused.find((x) => x.trackId === sourceId);
        const current = slot.sidechain?.[jack];
        const here = current?.trackId === sourceId;
        const off = !!refusal || here;
        const sub = refusal
          ? loopSentence(app, refusal.loop)
          : here
            ? t("mixer.sc.here")
            : current
              ? t("mixer.sc.switch", { name: app.project.tracks.find((x) => x.id === current.trackId)?.name ?? t("mixer.sc.goneName") })
              : t("mixer.sc.unset", { input: inputName(slot, jack) });
        const label = `${track.name} · ${slotLabel(slot)}`;
        const item = h(
          "button",
          { class: "sc-item", role: "menuitem", "aria-disabled": off ? "true" : null, "data-target": `${track.id}:${slot.id}:${jack}` },
          h("b", { text: label }),
          h("small", { text: sub }),
        );
        item.addEventListener("click", () => {
          if (off) {
            if (refusal) toast(t("mixer.sc.cannot", { name: label, reason: sub }), "error");
            return;
          }
          close();
          setSource(app, { trackId: track.id, slot, jack }, sourceId, current?.tap ?? "pre-fader");
        });
        menu.append(item);
      }
    }
  }
  if (menu.querySelectorAll(".sc-item").length === 0) menu.append(h("div", { class: "mh", text: t("mixer.sc.none") }));
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${rect.bottom + 6 + menu.offsetHeight < window.innerHeight - 8 ? rect.bottom + 6 : Math.max(8, rect.top - menu.offsetHeight - 6)}px`;
  const onDown = (e: Event) => {
    if (!menu.contains(e.target as Node) && e.target !== anchor) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      close();
      anchor.focus();
    }
  };
  function close() {
    menu.remove();
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
  }
  setTimeout(() => {
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  });
  (menu.querySelector<HTMLElement>(".sc-item:not([aria-disabled])") ?? menu.querySelector<HTMLElement>(".sc-item"))?.focus();
}

/** The 側鏈 → 目標 section of one strip: its targets, like sends, and the button that adds one. */
export function sidechainSection(app: App, trackId: string, d: Disposer): HTMLElement {
  const root = h("div", { class: "mx-sc", "data-role": "sidechain", "data-sc": trackId });
  const add = h("button", {
    class: "mx-scadd",
    "data-role": "sc-add",
    text: t("mixer.sc.add"),
    title: t("mixer.sc.addTitle"),
    "aria-haspopup": "menu",
    onclick: (e: Event) => openTargetMenu(app, e.currentTarget as HTMLElement, trackId),
  });
  d.add(
    effect(() => {
      void app.project.cells.revision.value;
      const rows = targetsOf(app, trackId).map((target) => {
        const slotName = `${target.track.name} · ${slotLabel(target.slot)}`;
        return h(
          "div",
          { class: "sct", "data-target": `${target.track.id}:${target.slot.id}:${target.jack}` },
          h(
            "div",
            { class: "sct-top" },
            h("button", {
              class: "sct-n",
              title: t("mixer.sc.open", { slot: slotName }),
              text: `→ ${target.track.name} ${shortSlotName(target.slot)}`,
              onclick: () => {
                openInsert(app, target.track.id, target.slot.id);
                app.ui.dock.value = "devices";
              },
            }),
            h("button", {
              class: "mx-x",
              "data-role": "sc-remove",
              text: "×",
              "aria-label": t("mixer.sc.remove", { slot: slotName }),
              title: t("mixer.sc.remove", { slot: slotName }),
              onclick: () => setSource(app, { trackId: target.track.id, slot: target.slot, jack: target.jack }, null, target.tap),
            }),
          ),
          h(
            "div",
            { class: "segt", role: "group", "aria-label": t("mixer.sc.tap") },
            ...(["pre-fader", "post-fader"] as const).map((tap) =>
              h("button", {
                "data-tap": tap,
                "aria-pressed": String(target.tap === tap),
                text: tapLabel(tap),
                onclick: () => setTap(app, target, trackId, tap),
              }),
            ),
          ),
        );
      });
      root.replaceChildren(h("div", { class: "lbl" }, h("span", { text: t("mixer.sc.title") })), ...rows, add);
    }),
  );
  return root;
}
