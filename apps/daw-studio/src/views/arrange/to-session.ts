import type { App } from "../../app";
import { h } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { clipsLanding, clipsLeaving } from "../session/clip-flight";
import { barsLabel, BLOCK_BARS, timelineSpans, timelineToScenes, type TimelineSpan } from "../session/from-timeline";
import { loopRegionExt } from "./loop-region";
import { showMenu, type MenuItem } from "./menu";

const ICON = `<svg viewBox="0 0 26 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 5h7M1 10h5M1 15h7M10 10h4m-2-2 2 2-2 2M18 3h6v5h-6zM18 12h6v5h-6z"/></svg>`;

let busy = false;

/** The button next to Follow: clips on the timeline become scenes, and the Session opens with them. */
export function toSessionButton(app: App): HTMLElement {
  const button = h("button", {
    class: "pill sm to-session",
    "data-role": "to-session",
    title: t("arrange.toSession.tip"),
    "aria-label": t("arrange.toSession.tip"),
    "aria-haspopup": "menu",
  });
  button.innerHTML = ICON;
  button.addEventListener("click", () => {
    const { left, bottom } = button.getBoundingClientRect();
    showMenu(left, bottom + 4, menuItems(app));
  });
  return button;
}

function menuItems(app: App): MenuItem[] {
  const { project } = app;
  const { sections, loop, blocks, song } = timelineSpans(project);
  const item = (label: string, spans: TimelineSpan[], hint: string): MenuItem => ({
    label,
    hint,
    disabled: !spans.length,
    run: () => void toSession(app, spans),
  });
  const count = (spans: TimelineSpan[], none: string) => (spans.length ? t("arrange.toSession.menu.count", { n: spans.length }) : none);
  const bars = (spans: TimelineSpan[], none: string) => (spans[0] ? barsLabel(project, spans[0]) : none);
  const noClips = t("arrange.toSession.menu.noClips");
  return [
    item(t("arrange.toSession.menu.sections"), sections, count(sections, project.markers.length ? noClips : t("arrange.toSession.menu.noSections"))),
    item(t("arrange.toSession.menu.blocks", { n: BLOCK_BARS }), blocks, count(blocks, noClips)),
    item(t("arrange.toSession.menu.loop"), loop, bars(loop, project.extension(loopRegionExt).value ? noClips : t("arrange.toSession.menu.noLoop"))),
    item(t("arrange.toSession.menu.song"), song, bars(song, noClips)),
  ];
}

/** Open the Session with the scenes made from `spans`; from the Arrangement, their clips fly there. */
export function flyToSession(app: App, spans: readonly TimelineSpan[], sceneIds: readonly string[]): void {
  const leaving = app.ui.view.value === "arrange" ? clipsLeaving(app, spans) : [];
  app.ui.view.value = "session";
  clipsLanding(leaving, sceneIds);
}

async function toSession(app: App, spans: TimelineSpan[]): Promise<void> {
  if (busy) return void toast(t("arrange.toSession.busy"), "warn");
  busy = true;
  // Joining clips renders them; most songs are done before anyone could read this.
  let dismiss: (() => void) | undefined;
  const slow = setTimeout(() => (dismiss = toast(t("arrange.toSession.working"), "info", 0)), 400);
  try {
    const result = await timelineToScenes(app, spans);
    if (result.status !== "done") {
      toast(result.status === "empty" ? t("arrange.toSession.menu.noClips") : t(`arrange.toSession.${result.status}`), "warn");
      return;
    }
    const names = result.scenes.map(({ name }) => name).join(t("arrange.toSession.comma"));
    // The person may have gone to another view while it rendered: they stay there.
    if (app.ui.view.value === "arrange")
      flyToSession(
        app,
        spans,
        result.scenes.map(({ id }) => id),
      );
    const done = t("arrange.toSession.done", { n: result.scenes.length, names });
    if (result.notes.length) toast([done, ...result.notes].join(" "), "warn", 12_000);
    else toast(done, "ok", 6000);
  } catch (error) {
    console.error("timeline to Session failed", error);
    toast(t("arrange.toSession.failed", { error: error instanceof Error ? error.message : String(error) }), "error");
  } finally {
    clearTimeout(slow);
    dismiss?.();
    busy = false;
  }
}
