import type { App } from "../../app";
import { t } from "../../i18n";
import { AGENT, logAgentAction, pointAt, sleep } from "../assistant/agent";
import { addComment, allComments, barLabel, excerpt } from "./model";
import { commentUi } from "./state";

/**
 * The assistant leaves one comment, the way its canned tasks edit: a fixed script (which stretch it picks and what it says is
 * not model output) that reads the real song and writes through the same comment store, under the assistant's own writer id,
 * as one Undo step of its own. It never answers replies by itself: the product has no assistant that listens.
 */
export async function assistantLeavesComment(app: App): Promise<{ ok: boolean; message: string }> {
  const overview = app.project.overview();
  const map = app.project.tempoMap;
  const clips = overview.tracks.flatMap((tr) => tr.clips.map((c) => ({ trackId: tr.id, start: c.startBeat, end: c.startBeat + c.durationBeats })));
  if (!clips.length) return { ok: false, message: t("comments.assistant.noSong") };
  const end = Math.max(...clips.map((c) => c.end));
  const markers = [...overview.markers].sort((a, b) => a.time - b.time);
  // candidate stretches: each section, else the whole song; the busiest one (most tracks sounding at once) gets the remark
  const spans = markers.length
    ? markers.map((m, i) => ({
        name: m.name,
        start: map.secondsToBeat(m.time),
        end: i + 1 < markers.length ? map.secondsToBeat(markers[i + 1]!.time) : Math.ceil(end / 4) * 4,
      }))
    : [{ name: "", start: 0, end: Math.ceil(end / 4) * 4 }];
  const tracksIn = (s: { start: number; end: number }) =>
    new Set(clips.filter((c) => c.start < s.end - 1e-6 && c.end > s.start + 1e-6).map((c) => c.trackId));
  const pick = spans.map((s) => ({ s, ids: tracksIn(s) })).sort((a, b) => b.ids.size - a.ids.size || a.s.start - b.s.start)[0]!;
  const dup = allComments(app.project).some(
    (c) => c.author === AGENT && !c.resolved && c.trackId === undefined && Math.abs(c.start - pick.s.start) < 1e-6,
  );
  if (dup) return { ok: false, message: t("comments.assistant.exists") };
  const text = pick.s.name
    ? t("comments.assistant.textSection", { section: pick.s.name, n: pick.ids.size })
    : t("comments.assistant.textSong", { n: pick.ids.size });
  const first = [...pick.ids][0];
  if (first) {
    await pointAt(app, first, pick.s.start, []); // the agent's pointer shows where it is looking, like its edits do
    await sleep(350);
  }
  const id = addComment(app, { start: pick.s.start, end: pick.s.end, text }, AGENT);
  if (!id) return { ok: false, message: t("comments.assistant.noSong") };
  const where = barLabel(app.project, { start: pick.s.start, end: pick.s.end });
  logAgentAction({
    tool: "comment",
    summary: t("comments.assistant.log", { text: excerpt(text, 40) }),
    status: "applied",
    detail: where,
    clips: [],
  });
  commentUi.panel.value = true;
  return { ok: true, message: t("comments.assistant.done", { where }) };
}
