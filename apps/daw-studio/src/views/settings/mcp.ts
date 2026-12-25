import { cell, effect } from "@audiorective/core";
import { connectCommands, startCommands } from "../../../../agent-connect";
import { h } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { settings } from "../../settings";
import { mcpAccess, mcpLast, mcpReconnect, mcpStatus } from "../mcp/bridge";
import { numberField, row, seg, toggle } from "./controls";

type Dispose = { add(fn: () => void): void };

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = Object.assign(document.createElement("textarea"), { value: text });
      document.body.append(area);
      area.select();
      const done = document.execCommand("copy");
      area.remove();
      return done;
    } catch {
      return false;
    }
  }
}

/** A command the person pastes into a terminal, with a copy button. */
function command(d: Dispose, name: string, label: string, text: () => string): HTMLElement {
  const code = h("pre", { class: "st-cmd", "data-role": `mcp-cmd-${name}` });
  const copy = h("button", {
    class: "pill sm",
    "data-role": `mcp-copy-${name}`,
    onclick: async () => toast(t((await copyText(code.textContent ?? "")) ? "settings.mcp.copied" : "settings.mcp.copyFailed"), "info", 1800),
  });
  d.add(
    effect(() => {
      code.textContent = text();
      copy.textContent = t("settings.mcp.copy");
    }),
  );
  return h("div", { class: "st-cmdblock" }, h("span", { class: "st-label" }, label), h("div", { class: "st-cmdbox" }, code, copy));
}

/** Which agent the line to copy starts. */
const agent = cell<"claude" | "codex">("claude");

/** One line that starts the agent and brings it to this page; copying it also lets the agent in. Gone once the agent is here. */
function startBlock(d: Dispose, code: HTMLElement, showLine: () => void): HTMLElement {
  const label = cell<"copy" | "copied" | "failed">("copy");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const button = h("button", {
    class: "pill on st-start-btn",
    "data-role": "mcp-start",
    onclick: async () => {
      // Listen first: the agent may be there before the person looks back at the page.
      settings.mcpEnabled.value = true;
      label.value = (await copyText(code.textContent ?? "")) ? "copied" : "failed";
      if (label.value === "failed") showLine(); // to be copied by hand
      clearTimeout(timer);
      timer = setTimeout(() => (label.value = "copy"), 4000);
    },
  });
  const el = h(
    "div",
    { class: "st-start" },
    seg(
      d,
      agent,
      [
        ["claude", "Claude Code"],
        ["codex", "Codex"],
      ],
      "mcp-agent",
    ),
    button,
    h("div", { class: "st-note" }, t("settings.mcp.start.note")),
  );
  d.add(
    effect(() => {
      code.textContent = startCommands("daw-studio", settings.mcpPort.value, t("settings.mcp.start.prompt"))[agent.value];
      button.textContent = t(
        label.value === "copied" ? "settings.mcp.start.copied" : label.value === "failed" ? "settings.mcp.copyFailed" : "settings.mcp.start.copy",
      );
      el.hidden = mcpStatus.value.state === "connected";
    }),
  );
  d.add(() => clearTimeout(timer));
  return el;
}

/** The rows of 設定 > 外部 agent（MCP）. */
export function mcpRows(d: Dispose): HTMLElement[] {
  const status = h("span", { class: "st-mcp-status", "data-role": "mcp-status" });
  const reason = h("div", { class: "st-note", "data-role": "mcp-reason" });
  const stop = h("button", { class: "pill sm", "data-role": "mcp-stop", onclick: () => (settings.mcpEnabled.value = false) }, t("settings.mcp.stop"));
  const statusBlock = h("div", { class: "st-mcp-block" });
  const retry = h("button", { class: "pill sm", "data-role": "mcp-retry", onclick: () => mcpReconnect() });
  d.add(
    effect(() => {
      const { state, reason: why } = mcpStatus.value;
      const access = mcpAccess.value;
      // An agent that is not there yet is not an error: the person starts it, so the page waits.
      const waiting = state === "connecting" || (state === "failed" && why !== "replaced" && access !== "denied");
      statusBlock.hidden = state === "off";
      status.dataset.state = waiting ? "connecting" : state;
      status.textContent = t(`settings.mcp.status.${waiting ? "waiting" : state}`);
      reason.textContent =
        state === "connected"
          ? mcpLast.value
            ? t("settings.mcp.last", { tool: mcpLast.value })
            : ""
          : state === "off"
            ? ""
            : why === "replaced"
              ? t("settings.mcp.reason.replaced")
              : access
                ? t(access === "denied" ? "settings.mcp.reason.browserBlocked" : "settings.mcp.reason.browserAsks")
                : t(why === "lost" ? "settings.mcp.reason.lost" : "settings.mcp.reason.waiting");
      reason.hidden = !reason.textContent;
      retry.textContent = t("settings.mcp.retry");
      // While it only waits for the agent, the page tries again by itself.
      retry.hidden = state !== "failed" || (why !== "replaced" && !access);
    }),
  );
  statusBlock.append(h("div", { class: "st-line" }, status, h("span", { class: "st-numwrap" }, retry, stop)), reason);
  const line = h("pre", { class: "st-cmd st-start-cmd", "data-role": "mcp-start-cmd" });
  const advanced = h(
    "details",
    { class: "st-adv", "data-role": "mcp-advanced" },
    h("summary", {}, t("settings.mcp.advanced")),
    row(t("settings.mcp.enable"), toggle(d, settings.mcpEnabled, "mcp-enabled"), t("settings.mcp.enable.note")),
    row(t("settings.mcp.port"), numberField(d, settings.mcpPort, { min: 1024, max: 65535, name: "mcp-port" }), t("settings.mcp.port.note")),
    row(t("settings.mcp.start.line"), null),
    line,
    row(t("settings.mcp.forGood"), null, t("settings.mcp.commands.note")),
    command(d, "claude", t("settings.mcp.claude"), () => connectCommands("daw-studio", settings.mcpPort.value).claude),
    command(d, "codex", t("settings.mcp.codex"), () => connectCommands("daw-studio", settings.mcpPort.value).codex),
  ) as HTMLDetailsElement;
  return [startBlock(d, line, () => (advanced.open = true)), statusBlock, advanced];
}
