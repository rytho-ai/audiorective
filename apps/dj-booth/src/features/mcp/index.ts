// features/mcp: lets an AI agent drive the booth through `@audiorective/mcp`. The page connects out to a server on 127.0.0.1 (the agent
// starts it); the agent's tools are generated from the command registry (tools.ts). Off until the person turns it on in Settings > AI agent
// (or opens the page with ?mcp[=port]). While on, a chip at the bottom right says whether an AI is connected and has a Disconnect button.
// While the booth performs a mix the agent planned, a line in its place says what the agent thinks as each move comes up, and stops the mix.
import type { App } from "../../core/app";
import type { Feature } from "../../core/features";
import { t } from "../../i18n";
import { settings } from "../../core/settings";
import { Scope } from "../../core/scope";
import { fmtTime, h, setText } from "../../ui/dom";
import { segmented } from "../../ui/widgets";
import { group, infoRow, toggleRow } from "../../ui/rows";
import { cell } from "@audiorective/core";
import { connectCommands, startCommands } from "../../../../agent-connect";
import { DEFAULT_PORT, McpLink, mcpEnabled, mcpPort, urlOverride, type McpStatus } from "./link";
import { strings } from "../../i18n/mcp";
import { buildTools } from "./tools";
import "./mcp.css";

let link: McpLink | null = null;
let booth: App | null = null;
/** which agent the line to copy starts */
const agent = cell<"claude" | "codex">("claude");

export const feature: Feature = {
  strings,
  // the way to Settings > AI agent from every screen; the chip at the bottom right takes over once an agent is connected
  indicators: [
    {
      id: "agent",
      order: 20,
      mount(root, app) {
        const scope = new Scope();
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML = '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>';
        const button = h(
          "button",
          { class: "btn mcp-connect", type: "button", title: t("mcp.connect.tip"), "aria-label": t("mcp.connect"), "data-role": "mcp-connect" },
          icon as unknown as Node,
          h("span", {}, t("mcp.connect")),
        );
        scope.on(button, "click", () => {
          app.settingsTab.value = "agent";
          app.route.value = "settings";
        });
        root.append(button);
        if (link) scope.sub(link.status, (s) => (root.hidden = s === "connected" || s === "replaced"));
        return () => scope.dispose();
      },
    },
  ],
  settings: [
    {
      id: "mcp.access",
      tab: "agent",
      mount(el) {
        const scope = new Scope();
        const label = h("span", { class: "row-label", "data-role": "mcp-status" });
        const stop = h("button", { class: "btn row-button", type: "button", "data-role": "mcp-stop" }, t("mcp.chip.disconnect"));
        scope.on(stop, "click", disconnect);
        const last = infoRow({ label: t("mcp.set.last"), value: "" });
        const hint = h("span", { class: "row-desc", role: "status", "data-role": "mcp-hint", hidden: true });
        const status = h("div", { class: "set-row", "data-setting": "mcp.status" }, h("div", { class: "row-text" }, label, hint), stop);
        const code = h("code", { class: "mcp-cmd mcp-start-cmd", "data-role": "mcp-start-cmd" });
        const advanced = h(
          "details",
          { class: "mcp-adv", "data-role": "mcp-advanced" },
          h("summary", {}, t("mcp.set.advanced")),
          toggleRow(scope, { id: "mcp.enabled", label: t("mcp.set.enable"), desc: t("mcp.set.enable.desc"), cell: mcpEnabled }),
          portRow(scope),
          h("div", { class: "set-row mcp-cmds" }, h("span", { class: "row-label" }, t("mcp.start.line")), code),
          last,
          commandsRow(scope),
        ) as HTMLDetailsElement;
        const start = startRow(scope, code, () => (advanced.open = true));
        const render = () => {
          const l = link;
          if (!l) return;
          label.textContent = t(`mcp.status.${l.status.value}`);
          status.hidden = l.status.value === "off";
          const held = l.status.value === "waiting" && l.access.value;
          hint.textContent = held
            ? t(held === "denied" ? "mcp.hint.blocked" : "mcp.hint.asks")
            : l.status.value === "waiting"
              ? t("mcp.hint.waiting")
              : l.status.value === "connected" && l.last.value
                ? t("mcp.chip.last", { tool: l.last.value.tool })
                : "";
          hint.hidden = !hint.textContent;
          start.hidden = l.status.value === "connected"; // nothing left to paste
          last.update?.(l.last.value ? `${l.last.value.tool} · ${new Date(l.last.value.at).toLocaleTimeString()}` : t("mcp.set.last.none"));
        };
        group(el, t("mcp.set.title"), start, status, advanced);
        if (link) {
          scope.sub(link.status, render);
          scope.sub(link.last, render);
          scope.sub(link.access, render);
        }
        return () => scope.dispose();
      },
    },
  ],
  install(app) {
    booth = app;
    const built = buildTools(app, (tool) => {
      if (link) link.last.value = { tool, at: Date.now() };
    });
    const l = (link = new McpLink(built.tools, app.ctx));
    const override = urlOverride();
    const apply = () => {
      if (override || mcpEnabled.value) l.open(override?.port ?? mcpPort.value);
      else {
        app.mix.cancel(); // access withdrawn: the plan it left ends too
        l.close();
      }
    };
    mcpEnabled.subscribe(apply, { immediate: false });
    mcpPort.subscribe(apply, { immediate: false });
    apply();
    const stopDock = mountDock(app, l);
    return () => {
      stopDock();
      app.mix.cancel();
      l.dispose();
      built.dispose();
      link = null;
      booth = null;
    };
  },
};

/** turn the setting off, close the socket now (also ends a ?mcp session, which the setting does not control) and end a mix the agent left */
function disconnect() {
  booth?.mix.cancel();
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

/** one line that starts the person's agent and brings it to this page; copying it also lets the agent in */
function startRow(scope: Scope, code: HTMLElement, showLine: () => void) {
  const button = h("button", { class: "btn on mcp-start-btn", type: "button", "data-role": "mcp-start" }, t("mcp.start.copy"));
  const render = () => (code.textContent = startCommands("dj-booth", mcpPort.value, t("mcp.start.prompt"))[agent.value]);
  scope.sub(agent, render);
  scope.sub(mcpPort, render);
  let timer = 0;
  scope.on(button, "click", async () => {
    // listen first: the agent may be there before the person looks back at the page
    mcpEnabled.value = true;
    const done = await navigator.clipboard.writeText(code.textContent ?? "").then(
      () => true,
      () => false,
    );
    if (!done) showLine(); // to be copied by hand
    button.textContent = t(done ? "mcp.start.copied" : "mcp.set.copyFailed");
    window.clearTimeout(timer);
    timer = window.setTimeout(() => (button.textContent = t("mcp.start.copy")), 4000);
  });
  return h(
    "div",
    { class: "set-row mcp-cmds", "data-setting": "mcp.start" },
    h(
      "div",
      { class: "mcp-start-head" },
      h("div", { class: "row-text" }, h("span", { class: "row-label" }, t("mcp.start.title")), h("span", { class: "row-desc" }, t("mcp.start.desc"))),
      segmented(
        scope,
        t("mcp.start.title"),
        [
          { value: "claude", label: "Claude Code" },
          { value: "codex", label: "Codex" },
        ],
        agent,
      ),
    ),
    button,
  );
}

/** the command that adds the server for good to the person's own agent, for each agent, with a copy button; it follows the port */
function commandsRow(scope: Scope) {
  const command = (id: "claude" | "codex", name: string) => {
    const code = h("code", { class: "mcp-cmd", "data-role": `mcp-cmd-${id}` });
    const copy = h("button", { class: "btn row-button", type: "button", "aria-label": t("mcp.set.copyFor", { name }) }, t("mcp.set.copy"));
    scope.sub(mcpPort, (port) => (code.textContent = connectCommands("dj-booth", port)[id]));
    scope.on(copy, "click", async () => {
      const done = await navigator.clipboard.writeText(code.textContent ?? "").then(
        () => true,
        () => false,
      );
      copy.textContent = t(done ? "mcp.set.copied" : "mcp.set.copyFailed");
      setTimeout(() => (copy.textContent = t("mcp.set.copy")), 1600);
    });
    return h("div", { class: "mcp-cmd-row" }, h("span", { class: "mcp-cmd-name" }, name), code, copy);
  };
  return h(
    "div",
    { class: "set-row mcp-cmds", "data-setting": "mcp.commands" },
    h("div", { class: "row-text" }, h("span", { class: "row-label" }, t("mcp.set.add")), h("span", { class: "row-desc" }, t("mcp.set.add.desc"))),
    command("claude", "Claude Code"),
    command("codex", "Codex"),
  );
}

/** the "AI connected" chip, or the thought while a mix is performed: fixed bottom right, outside the layouts so they stay through layout, route and language switches */
function mountDock(app: App, l: McpLink): () => void {
  const text = h("span", { class: "mcp-text" });
  const act = h("button", { class: "btn mcp-act", type: "button" });
  const dot = h("span", { class: "mcp-dot", "aria-hidden": "true" });
  const chip = h("div", { class: "mcp-chip", role: "status", "data-role": "mcp-chip", hidden: true }, dot, text, act);
  const thought = mountThought(app);
  const dock = h("div", { class: "mcp-dock" }, thought.el, chip);
  document.body.append(dock);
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
            ? l.access.value
              ? t("mcp.chip.browser")
              : t("mcp.chip.waiting", { port: l.currentPort })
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
    l.access.subscribe(render, { immediate: false }),
    settings.lang.subscribe(render, { immediate: false }),
  ];
  return () => {
    subs.forEach((u) => u());
    thought.dispose();
    dock.remove();
  };
}

/** what the agent thinks as the next move of its mix comes up; before that, when it comes. It stays without a connection: the plan does too. */
function mountThought(app: App) {
  const { mix } = app;
  const deck = h("span", { class: "mcp-deck" });
  const text = h("span", { class: "mcp-why", role: "status", "data-role": "mcp-thought" });
  const when = h("span", { class: "mcp-when" });
  const stop = h("button", { class: "btn mcp-act", type: "button", "data-role": "mcp-mix-stop" });
  const el = h("div", { class: "mcp-chip mcp-think", hidden: true }, deck, text, when, stop);
  stop.addEventListener("click", () => mix.cancel());
  const render = () => {
    const said = mix.thought.value;
    el.hidden = !mix.running.value && !said;
    if (el.hidden) return;
    deck.hidden = !said?.deck;
    if (said?.deck) deck.dataset.deck = deck.textContent = said.deck;
    text.classList.toggle("said", !!said);
    setText(text, said?.why ?? t("mcp.mix.planned"));
    setText(stop, t("mcp.mix.stop"));
    stop.hidden = !mix.running.value;
    tick();
  };
  const tick = () => {
    if (el.hidden) return;
    const next = mix.thought.value ? null : mix.next();
    when.hidden = !next;
    if (!next) return;
    const s = next.inSeconds;
    setText(when, s === null ? t("mcp.mix.waiting", { deck: mix.clockDeck ?? "" }) : t("mcp.mix.next", { time: fmtTime(Math.ceil(s), false) }));
  };
  const subs = [
    mix.running.subscribe(render, { immediate: true }),
    mix.thought.subscribe(render, { immediate: false }),
    settings.lang.subscribe(render, { immediate: false }),
    app.onFrame(tick),
  ];
  return { el, dispose: () => subs.forEach((u) => u()) };
}

export { DEFAULT_PORT };
