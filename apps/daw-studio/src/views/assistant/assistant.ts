import { effect } from "@audiorective/core";
import { selectionsOf } from "@audiorective/daw/selection";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { AGENT, agentLog, callTool, onLogChange, runPlan, clearLog, pointAt, type LogEntry } from "./agent";
import { TASKS } from "./tasks";
import { assistantLeavesComment } from "../comments/assistant";
import "./assistant.css";

const example = () => `{
  "label": ${JSON.stringify(t("assistant.exampleLabel"))},
  "ops": [
    { "type": "setClipName", "clip": { "clipId": "clip15" }, "name": "Keys intro" }
  ]
}`;

const STATUSES = ["applied", "noop", "conflict", "rejected", "error", "read", "ok"] as const;
const statusLabel = (status: string): string =>
  (STATUSES as readonly string[]).includes(status) ? t(`assistant.status.${status as (typeof STATUSES)[number]}`) : status;

/**
 * Agent edits panel. The "agent" is the in-page MCP tool layer (`mcpTools(ws, { author: "Assistant" })`) driven by canned
 * tasks or a pasted JSON request; it edits the same song as the person, under its own writer name, with its own undo.
 */
export function mountAssistant(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const isMine = (author: string | undefined) => !author || author === app.author;

  // ---- undo row
  const toast = h("div", { class: "as-toast", "data-open": "false" });
  let toastTimer = 0;
  const say = (text: string, kind: "ok" | "warn" = "ok") => {
    toast.textContent = text;
    toast.dataset.open = "true";
    toast.dataset.kind = kind;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.dataset.open = "false"), 5000);
  };
  const undoMineLabel = h("span", { class: "as-undo-label" });
  const undoAgentLabel = h("span", { class: "as-undo-label" });
  const doUndo = (who: "me" | "agent") => {
    const name = who === "me" ? t("assistant.you") : t("assistant.agentName");
    const entries = app.project.cells.historyEntries.value.filter((e) => e.side === "undo");
    const target = entries.find((e) => (who === "me" ? isMine(e.author) : e.author === AGENT));
    let r;
    if (who === "agent") r = app.project.undo({ author: AGENT });
    else if (target?.author) r = app.project.undo({ author: app.author });
    else if (target && target === entries[0])
      r = app.project.undo(); // an author-less edit (made by a view) is the person's, but only the top step can be taken without a name
    else if (target) return say(t("assistant.undoBlocked"), "warn");
    else r = app.project.undo({ author: app.author });
    const label = (target?.label ?? "").replace(/^Agent: /, "");
    if (r.status === "applied") say(t("assistant.undone", { name, label }));
    else if (r.status === "conflict") say(t("assistant.undoConflict", { name, label }), "warn");
    else say(t("assistant.nothingToUndo", { name }), "warn");
  };
  const undoMine = h(
    "button",
    { class: "pill sm as-undo", "data-act": "undo-mine", onclick: () => doUndo("me") },
    h("b", { text: t("assistant.undoMine") }),
    undoMineLabel,
  );
  const undoAgent = h(
    "button",
    { class: "pill sm as-undo agent", "data-act": "undo-agent", onclick: () => doUndo("agent") },
    h("b", { text: t("assistant.undoAgent") }),
    undoAgentLabel,
  );

  // ---- pointers of the writers
  const pointerLine = h("div", { class: "as-pointers" });

  // ---- canned tasks
  const busy = { v: false };
  const taskButtons = TASKS.map((task) =>
    h("button", {
      class: "pill sm as-task",
      "data-task": task.id,
      text: task.label,
      onclick: async () => {
        if (busy.v) return;
        busy.v = true;
        root.classList.add("working");
        try {
          const plan = await task.plan(app);
          if (typeof plan === "string") {
            agentLog.unshift({
              id: Date.now(),
              at: Date.now(),
              tool: "plan",
              summary: task.label,
              status: "error",
              detail: plan,
              clips: [],
              raw: plan,
            });
            renderLog();
            say(plan, "warn");
            return;
          }
          const { entry } = await runPlan(app, plan);
          say(
            t("assistant.result", { label: task.label, status: statusLabel(entry.status) }) +
              (entry.detail ? t("assistant.detail", { detail: entry.detail }) : ""),
            entry.status === "applied" ? "ok" : "warn",
          );
        } finally {
          busy.v = false;
          root.classList.remove("working");
        }
      },
    }),
  );

  // the assistant's comment: scripted like the tasks above, but it goes through the comment store under the assistant's own id
  const commentButton = h("button", {
    class: "pill sm as-task",
    "data-task": "comment",
    title: t("comments.assistant.tip"),
    text: t("comments.assistant.task"),
    onclick: async () => {
      if (busy.v) return;
      busy.v = true;
      root.classList.add("working");
      try {
        const r = await assistantLeavesComment(app);
        say(r.message, r.ok ? "ok" : "warn");
      } finally {
        busy.v = false;
        root.classList.remove("working");
      }
    },
  });

  // ---- free JSON request
  const box = h("textarea", {
    class: "as-json",
    spellcheck: "false",
    rows: "6",
    placeholder: t("assistant.jsonPlaceholder"),
  });
  const runJson = async () => {
    let req: any;
    try {
      req = JSON.parse(box.value);
    } catch (err) {
      say(t("assistant.jsonError", { error: err instanceof Error ? err.message : String(err) }), "warn");
      return;
    }
    if (busy.v) return;
    busy.v = true;
    root.classList.add("working");
    try {
      if (req && typeof req.tool === "string") {
        const { entry } = await callTool(app, req.tool, req.args ?? {});
        say(
          t("assistant.result", { label: req.tool, status: statusLabel(entry.status) }),
          entry.status === "error" || entry.status === "rejected" ? "warn" : "ok",
        );
      } else if (req && Array.isArray(req.ops)) {
        const version = req.expectedVersion ?? app.project.overview().version;
        // point at the first track the request names, so the person can see where the agent is working
        const firstTrack = JSON.stringify(req.ops).match(/"trackId":"([^"]+)"/)?.[1] ?? app.project.tracks[0]?.id;
        if (firstTrack) await pointAt(app, firstTrack, 0, []);
        const { entry, receipt } = await callTool(app, "apply_edits", {
          expectedVersion: version,
          label: req.label ?? t("assistant.edit.default"),
          ops: req.ops,
        });
        const touched = [...(receipt?.created ?? []), ...(receipt?.changed ?? [])].filter((x: unknown) => typeof x === "string") as string[];
        if (touched.length && firstTrack) await pointAt(app, firstTrack, 0, touched);
        say(
          t("assistant.applyResult", { status: statusLabel(entry.status) }) + (entry.detail ? t("assistant.detail", { detail: entry.detail }) : ""),
          entry.status === "applied" ? "ok" : "warn",
        );
      } else say(t("assistant.badRequest"), "warn");
    } finally {
      busy.v = false;
      root.classList.remove("working");
    }
  };

  // ---- person edits (stand-ins so the interleaving can be tried without leaving the panel)
  const personEdit = (label: string, run: () => void) => () => {
    app.project.edit(label, run, { author: app.author });
    say(t("assistant.result", { label: app.author, status: label }));
  };
  const lastAgentClip = () => agentLog.flatMap((e) => e.clips).find((c) => c.how !== "removed")?.id;
  const personRow = h(
    "div",
    { class: "as-row" },
    h("button", {
      class: "pill sm",
      "data-act": "person-mute",
      text: t("assistant.personMute"),
      onclick: personEdit("Toggle Hats mute", () => {
        const t = app.project.tracks.find((x) => x.name === "Hats");
        if (t) app.project.setTrackMuted(t.id, !t.muted);
      }),
    }),
    h("button", {
      class: "pill sm",
      "data-act": "person-move",
      text: t("assistant.personMove"),
      onclick: () => {
        const id = lastAgentClip();
        const clip =
          id &&
          app.project
            .overview()
            .tracks.flatMap((t) => t.clips)
            .find((c) => c.id === id);
        if (!clip) return say(t("assistant.noAgentClip"), "warn");
        personEdit(t("assistant.edit.nudge", { name: clip.name ?? clip.id }), () => {
          // moveClip takes the clip's own unit: beats for MIDI, seconds for audio
          const to = clip.kind === "midi" ? clip.startBeat + 1 : app.project.tempoMap.beatToSeconds(clip.startBeat + 1);
          app.project.moveClip(clip.id, clip.trackId, to);
        })();
      },
    }),
  );

  // ---- log + history
  const logEl = h("div", { class: "as-log", "data-role": "agent-log" });
  const chip = (name: string) =>
    h("span", {
      class: `as-chip${isMine(name) ? " me" : " agent"}`,
      text: isMine(name) ? app.author : name === AGENT ? t("assistant.agentName") : name,
    });
  function renderLog() {
    if (!agentLog.length) {
      logEl.replaceChildren(h("div", { class: "as-empty", text: t("assistant.emptyLog") }));
      return;
    }
    logEl.replaceChildren(
      ...agentLog.map((e: LogEntry) =>
        h(
          "div",
          { class: "as-entry", "data-status": e.status },
          h(
            "div",
            { class: "as-entry-head" },
            h("span", { class: "as-tool", text: e.tool }),
            h("span", { class: "as-status", text: statusLabel(e.status) }),
          ),
          h("div", { class: "as-summary", text: e.summary }),
          e.detail ? h("div", { class: "as-detail", text: e.detail }) : null,
          h("details", { class: "as-raw" }, h("summary", { text: t("assistant.rawResult") }), h("pre", { text: e.raw.slice(0, 2000) })),
          e.clips.length
            ? h(
                "div",
                { class: "as-clips" },
                ...e.clips.map((c) =>
                  h("span", { class: `as-clip ${c.how}`, title: c.id, text: `${{ created: "+", changed: "~", removed: "−" }[c.how]} ${c.name}` }),
                ),
              )
            : null,
        ),
      ),
    );
  }
  d.add(onLogChange(renderLog));
  renderLog();

  const historyEl = h("div", { class: "as-history", "data-role": "agent-history" });
  d.add(
    effect(() => {
      const project = app.project;
      const entries = project.cells.historyEntries.value;
      const mine = entries.find((e) => e.side === "undo" && isMine(e.author));
      const theirs = entries.find((e) => e.side === "undo" && e.author === AGENT);
      undoMineLabel.textContent = mine ? mine.label : t("assistant.nothingUndo");
      undoAgentLabel.textContent = theirs ? theirs.label.replace(/^Agent: /, "") : t("assistant.nothingUndo");
      undoMine.toggleAttribute("data-empty", !mine);
      undoAgent.toggleAttribute("data-empty", !theirs);
      historyEl.replaceChildren(
        ...(entries.length
          ? entries
              .slice(0, 40)
              .map((e) =>
                h(
                  "div",
                  { class: `as-hist${e.side === "redo" ? " redo" : ""}`, "data-author": e.author ?? "" },
                  chip(e.author ?? ""),
                  h("span", { class: "as-hist-label", text: e.label.replace(/^Agent: /, t("assistant.agentPrefix")) }),
                  e.side === "redo" ? h("span", { class: "as-redo", text: t("assistant.undoneTag") }) : null,
                ),
              )
          : [h("div", { class: "as-empty", text: t("assistant.noHistory") })]),
      );
    }),
  );

  d.add(
    effect(() => {
      const writers = selectionsOf(app.project).value;
      const barBeats = app.project.meterMap.barBeatsAt(0);
      const tracks = app.project.tracks;
      // the person is always listed (even before the mouse has been over a lane)
      const rows: Array<[string, (typeof writers)[string]]> = Object.entries(writers);
      if (!writers[app.author])
        rows.unshift([
          app.author,
          { trackId: null, clipIds: [], openClipId: null, noteIds: [], notes: [], range: null, pointer: null } as (typeof writers)[string],
        ]);
      rows.sort(([a], [b]) => Number(b === app.author) - Number(a === app.author));
      const lines = rows.map(([name, s]) => {
        const p = s.pointer;
        const where = p
          ? t("assistant.where", {
              track: p.trackId ? tracks.findIndex((x) => x.id === p.trackId) + 1 : "-",
              bar: (p.beat / barBeats + 1).toFixed(1),
            })
          : "—";
        return h(
          "div",
          { class: "as-pointer", "data-writer": name },
          chip(name === app.author ? app.author : name),
          h("span", { text: t("assistant.pointingAt", { where }) }),
          s.clipIds.length ? h("span", { class: "as-sel", text: t("assistant.selected", { n: s.clipIds.length }) }) : null,
        );
      });
      pointerLine.replaceChildren(...(lines.length ? lines : [h("div", { class: "as-empty", text: t("assistant.noPointers") })]));
    }),
  );

  const panel = h(
    "div",
    { class: "as-panel" },
    h(
      "div",
      { class: "as-head" },
      h("strong", { text: t("assistant.title") }),
      h("span", { class: "as-chip agent", text: t("assistant.agentName") }),
      h("span", { class: "as-sub", text: t("assistant.sub") }),
    ),
    h(
      "div",
      { class: "as-scroll" },
      h("div", { class: "as-undo-row" }, undoMine, undoAgent),
      toast,
      h("div", { class: "as-sec" }, h("div", { class: "as-h", text: t("assistant.h.pointers") }), pointerLine),
      h(
        "div",
        { class: "as-sec" },
        h("div", { class: "as-h", text: t("assistant.h.tasks") }),
        h("div", { class: "as-tasks" }, ...taskButtons, commentButton),
      ),
      h(
        "div",
        { class: "as-sec" },
        h(
          "div",
          { class: "as-h" },
          t("assistant.h.json"),
          h("button", { class: "as-link", text: t("assistant.example"), onclick: () => (box.value = example()) }),
        ),
        box,
        h(
          "div",
          { class: "as-row" },
          h("button", { class: "pill sm accent", "data-act": "run-json", text: t("assistant.send"), onclick: () => void runJson() }),
        ),
      ),
      h("div", { class: "as-sec" }, h("div", { class: "as-h", text: t("assistant.h.simulate") }), personRow),
      h(
        "div",
        { class: "as-sec" },
        h("div", { class: "as-h" }, t("assistant.h.log"), h("button", { class: "as-link", text: t("assistant.clear"), onclick: () => clearLog() })),
        logEl,
      ),
      h("div", { class: "as-sec" }, h("div", { class: "as-h", text: t("assistant.h.history") }), historyEl),
    ),
  );
  root.append(panel);

  // the writers' pointer overlay is mounted once for the whole session by shell.ts

  return () => {
    d.run();
    clearTimeout(toastTimer);
    panel.remove();
  };
}
