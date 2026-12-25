import { effect } from "@audiorective/core";
import { connectCommands } from "../../../../agent-connect";
import { h } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { settings } from "../../settings";
import { mcpAccess, mcpReconnect, mcpStatus } from "../mcp/bridge";
import { numberField, row, toggle } from "./controls";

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

/** The rows of 設定 > 外部 agent（MCP）. */
export function mcpRows(d: Dispose): HTMLElement[] {
  const status = h("span", { class: "st-mcp-status", "data-role": "mcp-status" });
  const reason = h("div", { class: "st-note", "data-role": "mcp-reason" });
  const retry = h("button", { class: "pill sm", "data-role": "mcp-retry", onclick: () => mcpReconnect() });
  d.add(
    effect(() => {
      const { state, reason: why } = mcpStatus.value;
      status.dataset.state = state;
      status.textContent = t(`settings.mcp.status.${state}`);
      const held = (state === "connecting" || why === "unreachable") && mcpAccess.value;
      reason.textContent = held
        ? t(held === "denied" ? "settings.mcp.reason.browserBlocked" : "settings.mcp.reason.browserAsks")
        : why
          ? t(`settings.mcp.reason.${why}`, { port: settings.mcpPort.value })
          : "";
      reason.hidden = !held && !why;
      retry.textContent = t("settings.mcp.retry");
      retry.hidden = state !== "failed";
    }),
  );
  return [
    row(t("settings.mcp.enable"), toggle(d, settings.mcpEnabled, "mcp-enabled"), t("settings.mcp.enable.note")),
    row(t("settings.mcp.port"), numberField(d, settings.mcpPort, { min: 1024, max: 65535, name: "mcp-port" }), t("settings.mcp.port.note")),
    row(t("settings.mcp.status"), h("span", { class: "st-numwrap" }, status, retry)),
    row("", reason),
    row(
      "",
      command(d, "claude", t("settings.mcp.claude"), () => connectCommands("audiorective", settings.mcpPort.value).claude),
    ),
    row(
      "",
      command(d, "codex", t("settings.mcp.codex"), () => connectCommands("audiorective", settings.mcpPort.value).codex),
      t("settings.mcp.commands.note"),
    ),
  ];
}
