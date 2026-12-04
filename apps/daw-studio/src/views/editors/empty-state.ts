import { selectionFor } from "@audiorective/daw/selection";
import type { ProjectTrack } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h } from "../../dom";
import { trackColor } from "../../colors";
import { isDrumTrack } from "../../music";
import { t } from "../../i18n";

/** The first MIDI clip of a track, by time: what a quick link opens. */
const firstMidiClip = (track: ProjectTrack) => [...track.clips].filter((c) => c.kind === "midi").sort((a, b) => a.time - b.time)[0];

/**
 * An editor with nothing open says what to do next and offers the tracks it can open right now as quick links.
 * `drums` picks which family of MIDI tracks the links list.
 */
export function emptyEditor(host: HTMLElement, app: App, opts: { title: string; text: string; drums: boolean; extra?: HTMLElement }): () => void {
  const project = app.project;
  const sel = selectionFor(project);
  const links = project.tracks
    .filter((tr) => tr.kind === "midi" && isDrumTrack(tr) === opts.drums && firstMidiClip(tr))
    .map((tr) =>
      h(
        "button",
        {
          class: "pill sm ed-link",
          "data-role": "ed-link",
          title: t("editors.open.first", { name: tr.name }),
          onclick: () => {
            const clip = firstMidiClip(tr)!;
            app.ui.selectedTrackId.value = tr.id;
            sel.selectTrack(tr.id);
            sel.selectClips([clip.id]);
            sel.openClip(clip.id);
          },
        },
        h("span", { class: "dot", style: { background: trackColor(project, tr.id) } }),
        tr.name,
      ),
    );
  const el = h(
    "div",
    { class: "ed-empty" },
    h(
      "div",
      { class: "ed-empty-body" },
      h("strong", {}, opts.title),
      h("span", {}, opts.text),
      links.length ? h("div", { class: "ed-links" }, h("span", { class: "section-label" }, t("editors.open.or")), ...links) : null,
      opts.extra ?? null,
    ),
  );
  host.append(el);
  return () => el.remove();
}
