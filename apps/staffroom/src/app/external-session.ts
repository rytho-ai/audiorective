/**
 * The external agent (Claude Code, Codex over MCP) and its link to the UI: the tools the page serves, the connection to the relay, the saved
 * settings, and what a finished call does to the screen (flash the notes it wrote, log it, redraw).
 *
 * Reads: the Project, `state.mode`, `state.external`. Its proposals go to the same store as the scripted agent's.
 */

import { agentTools, installAgentBridge, type AgentBridge } from "../agent-bridge";
import { type AgentSource, describeCall, loadSettings, relayUrl, saveSettings, validPort } from "../external-agent";
import { INSTRUMENTS } from "../score/instruments";
import { refreshChat, refreshPanel, scheduleRender } from "../ui/render-loop";
import { toast } from "../ui/toast";
import { proposals } from "./agent-session";
import { parts, project } from "./model";
import { state } from "./state";

/** Measures the last `propose_measures` call sent, by part, so its log line can say where. */
let sent: { clipId: string; measures: number[] }[] = [];

const partName = (clipId: string) => {
  const part = parts().find((p) => p.clipId === clipId);
  return part ? INSTRUMENTS[part.instrument].name : "（已不存在的聲部）";
};

/** `export_midi`: the browser saves the file, as it does for MusicXML. */
function saveFile(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/midi" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`外部 Agent 匯出了 ${name}`);
}

const tools = agentTools({
  project,
  /** Read on every call: the panel's switch applies at once. Until the person chooses, the safe one. */
  mode: () => state.mode ?? "propose",
  proposals: {
    propose(clipId, measureIndex, notes, reason) {
      proposals.add(clipId, measureIndex, notes, { by: "external", reason, label: "外部 Agent 的提議" });
      const entry = sent.find((s) => s.clipId === clipId);
      if (entry) entry.measures.push(measureIndex + 1);
      else sent.push({ clipId, measures: [measureIndex + 1] });
    },
    status: () => ({ pending: proposals.pendingBy("external"), answered: proposals.takeAnswered("external") }),
  },
  save: saveFile,
});

let bridge: AgentBridge | undefined;

function connect() {
  bridge?.close();
  state.mode ??= "propose";
  bridge = installAgentBridge({
    tools,
    project,
    url: relayUrl(state.external.port),
    onStatus: (status) => {
      state.external.status = status;
      refreshPanel();
      refreshChat();
    },
    onCall: (call) => {
      const batch = sent;
      sent = [];
      state.external.log.add(describeCall(call, partName, batch));
      const now = performance.now();
      for (const id of [...(call.changed?.addedNoteIds ?? []), ...(call.changed?.changedNoteIds ?? [])]) state.recentAgent.set(id, now);
      if (call.changed) setTimeout(scheduleRender, 2600);
      scheduleRender();
      refreshPanel();
      refreshChat();
    },
  });
}

function disconnect() {
  bridge?.close();
  bridge = undefined;
}

const persist = () => saveSettings({ source: state.agentSource, on: state.external.on, port: state.external.port });

/** Restore the saved settings and, when the person left the external agent on, connect. Call once, after the panel is bound. */
export function startExternalSession() {
  const saved = loadSettings();
  state.agentSource = saved.source;
  state.external.on = saved.on;
  state.external.port = saved.port;
  if (saved.source === "external" && saved.on) connect();
  refreshPanel();
  refreshChat();
}

export function chooseSource(source: AgentSource) {
  state.agentSource = source;
  persist();
  refreshPanel();
  refreshChat();
}

/** The switch. Turning it off disconnects at once; the relay then answers "no page connected". */
export function setExternalOn(on: boolean) {
  state.external.on = on;
  if (on) connect();
  else disconnect();
  persist();
  refreshPanel();
}

/** Change the relay port. Returns false (and changes nothing) when it is not a usable port. */
export function setExternalPort(port: number): boolean {
  if (!validPort(port)) return false;
  state.external.port = port;
  persist();
  if (state.external.on) connect();
  refreshPanel();
  return true;
}

/** Try again now: after "failed", or to take the relay back from another page. */
export function reconnectExternal() {
  if (state.external.on) connect();
}
