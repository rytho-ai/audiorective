import type { McpTool } from "@audiorective/daw/mcp";
import type { App } from "../../app";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { flyToSession } from "../arrange/to-session";
import { AGENT } from "../assistant/agent";
import { BLOCK_BARS, timelineSpans, timelineToScenes, type TimelineSpans } from "../session/from-timeline";
import { fail, isRecord, ok, unknownFields } from "./tools";

const SOURCES = ["sections", "blocks", "loop", "song"] as const satisfies readonly (keyof TimelineSpans)[];

/** `timeline_to_scenes`: the button next to Follow in the Arrangement, for an agent. The person stays in the view they are in and gets a button to look. */
export function sceneTools(app: App): McpTool[] {
  const toScenes: McpTool = {
    name: "timeline_to_scenes",
    category: "edit",
    description: `Turn the arrangement into Session scenes, as one undoable step after the scenes there are; the timeline is not changed. \`from\`: "sections" (one scene per marker), "blocks" (one every ${BLOCK_BARS} bars), "loop" (the loop region) or "song" (all of it as one scene). Every track that has clips gets a slot as long as the scene: its MIDI joined into one clip, its audio as it is or joined into one recording, a silent clip where it rests. Use this instead of copying clips to slots one by one: an empty slot would let the arrangement play through. Returns the new scenes (launch them with session_launch) and \`notes\` on what stays behind on the timeline. For other ranges, set the markers first with apply_edits.`,
    inputSchema: { type: "object", properties: { from: { type: "string", enum: [...SOURCES] } }, required: ["from"] },
    async call(raw) {
      if (!isRecord(raw)) return fail("Arguments must be an object.");
      const extra = unknownFields(raw, ["from"]);
      if (extra) return fail(extra);
      const from = raw.from as (typeof SOURCES)[number];
      if (!SOURCES.includes(from)) return fail(`"from" must be one of: ${SOURCES.join(", ")}.`);
      const { project } = app;
      const all = timelineSpans(project);
      const spans = all[from];
      if (!spans.length) {
        const others = SOURCES.filter((source) => all[source].length);
        return fail(`The song has nothing for "${from}". ${others.length ? `It has: ${others.join(", ")}.` : "There are no clips on its timeline."}`);
      }
      const result = await timelineToScenes(app, spans, AGENT);
      if (result.status === "pending") return fail("The audio of a clip is still downloading. Call again in a few seconds.");
      if (result.status !== "done") return fail("The song changed while its clips were joined, so no scene was added. Call again.");
      const ids = result.scenes.map(({ id }) => id);
      toast(t("arrange.toSession.byAgent", { n: ids.length }), "info", 10_000, {
        label: t("arrange.toSession.show"),
        run: () => flyToSession(app, spans, ids),
      });
      const bar = (beat: number) => project.meterMap.beatToBar(beat).bar;
      return ok({
        status: "applied",
        scenes: result.scenes.map(({ id, name }, i) => ({
          id,
          name,
          startBar: bar(spans[i]!.startBeat),
          endBar: bar(spans[i]!.endBeat - 1e-6),
        })),
        notes: result.notes,
      });
    },
  };
  return [toScenes];
}
