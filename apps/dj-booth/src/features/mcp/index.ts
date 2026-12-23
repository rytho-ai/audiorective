// features/mcp: lets an AI agent drive the booth through `@audiorective/mcp`. The page connects out to a server on 127.0.0.1 (the agent
// starts it); the agent's tools are generated from the command registry (tools.ts). Off until the person turns it on in Settings > Audio
// (or opens the page with ?mcp[=port]). While on, a chip at the bottom right says whether an AI is connected and has a Disconnect button.
import type { Feature } from "../../core/features";
import { t } from "../../core/i18n";
import { settings } from "../../core/settings";
import { Scope } from "../../core/scope";
import { h } from "../../ui/dom";
import { buttonRow, group, infoRow, toggleRow } from "../../ui/rows";
import { DEFAULT_PORT, McpLink, mcpEnabled, mcpPort, urlOverride, type McpStatus } from "./link";
import { strings } from "@audiorective/i18n/dj-booth/mcp";
import { buildTools } from "./tools";
import "./mcp.css";

let link: McpLink | null = null;

export const feature: Feature = {
  strings,
  settings: [
    {
      id: "mcp.access",
      tab: "audio",
      order: 900,
      mount(el) {
        const scope = new Scope();
        const status = infoRow({ label: t("mcp.set.status"), value: "" });
        const last = infoRow({ label: t("mcp.set.last"), value: "" });
        const render = () => {
          const l = link;
          if (!l) return;
          status.update?.(t(`mcp.status.${l.status.value}`) + (l.status.value === "off" ? "" : ` · 127.0.0.1:${l.currentPort}`));
          last.update?.(l.last.value ? `${l.last.value.tool} · ${new Date(l.last.value.at).toLocaleTimeString()}` : t("mcp.set.last.none"));
        };
        group(
          el,
          t("mcp.set.title"),
          toggleRow(scope, { id: "mcp.enabled", label: t("mcp.set.enable"), desc: t("mcp.set.enable.desc"), cell: mcpEnabled }),
          portRow(scope),
          status,
          last,
          buttonRow({ id: "mcp.disconnect", label: t("mcp.set.disconnect"), button: t("mcp.chip.disconnect"), onClick: () => disconnect() }),
        );
        if (link) {
          scope.sub(link.status, render);
          scope.sub(link.last, render);
        }
        return () => scope.dispose();
      },
    },
  ],
  install(app) {
    const built = buildTools(app, (tool) => {
      if (link) link.last.value = { tool, at: Date.now() };
    });
    const l = (link = new McpLink(built.tools, app.ctx));
    const override = urlOverride();
    const apply = () => {
      if (override || mcpEnabled.value) l.open(override?.port ?? mcpPort.value);
      else l.close();
    };
    mcpEnabled.subscribe(apply, { immediate: false });
    mcpPort.subscribe(apply, { immediate: false });
    apply();
    const stopChip = mountChip(l);
    return () => {
      stopChip();
      l.close();
      built.dispose();
      link = null;
    };
  },
};

/** turn the setting off and close the socket now (also ends a ?mcp session, which the setting does not control) */
function disconnect() {
  mcpEnabled.value = false;
  link?.close();
}

function portRow(scope: Scope) {
  const input = h("input", {
    class: "mcp-port",
    type: "number",
    min: 1024,
    max: 65535,
    step: 1,
    "aria-label": t("mcp.set.port"),
    "data-role": "mcp-port",
  });
  input.value = String(mcpPort.value);
  scope.on(input, "change", () => {
    const n = Number(input.value);
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) mcpPort.value = n;
    else input.value = String(mcpPort.value);
  });
  const row = h(
    "div",
    { class: "set-row", "data-setting": "mcp.port" },
    h("div", { class: "row-text" }, h("span", { class: "row-label" }, t("mcp.set.port")), h("span", { class: "row-desc" }, t("mcp.set.port.desc"))),
    input,
  );
  return row;
}

/** the "AI connected" chip: fixed bottom right, outside the layouts so it stays through layout, route and language switches */
function mountChip(l: McpLink): () => void {
  const text = h("span", { class: "mcp-text" });
  const act = h("button", { class: "btn mcp-act", type: "button" });
  const dot = h("span", { class: "mcp-dot", "aria-hidden": "true" });
  const chip = h("div", { class: "mcp-chip", role: "status", "data-role": "mcp-chip", hidden: true }, dot, text, act);
  document.body.append(chip);
  const render = () => {
    const s: McpStatus = l.status.value;
    chip.hidden = s === "off";
    chip.dataset.state = s;
    const last = l.last.value ? ` · ${t("mcp.chip.last", { tool: l.last.value.tool })}` : "";
    text.textContent =
      s === "connected"
        ? t("mcp.chip.connected") + last
        : s === "replaced"
          ? t("mcp.chip.replaced")
          : s === "waiting"
            ? t("mcp.chip.waiting", { port: l.currentPort })
            : "";
    act.textContent = s === "replaced" ? t("mcp.chip.reconnect") : t("mcp.chip.disconnect");
  };
  act.addEventListener("click", () => {
    if (l.status.value === "replaced") l.takeBack();
    else {
      disconnect();
    }
  });
  const subs = [
    l.status.subscribe(render, { immediate: true }),
    l.last.subscribe(render, { immediate: false }),
    settings.lang.subscribe(render, { immediate: false }),
  ];
  return () => {
    subs.forEach((u) => u());
    chip.remove();
  };
}

export { DEFAULT_PORT };
