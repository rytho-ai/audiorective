/**
 * Connecting a person's own agent to an app's page, for every app that offers it: the commands that add the relay, and whether the browser
 * holds the connection back. No DOM and no words: each app shows these in its own design and language.
 */

const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const pageOrigin = () => globalThis.location?.origin ?? "";

/** How an agent host runs the relay from npm. The relay only accepts loopback page origins by default, so any other page names its own. */
function relayArgs(port: number, origin: string): string[] {
  const allow = origin && origin !== "null" && !LOOPBACK_ORIGIN.test(origin) ? ["--allow-origin", origin] : [];
  return ["-y", "@audiorective/mcp@next", "--port", String(port), ...allow];
}

/**
 * One line per agent that starts it with the relay for this session only and gives it `prompt` as its first message: pasted into a terminal,
 * the agent joins the page by itself. Nothing is saved in the agent's settings, so it can be pasted again and again. For a shell that knows
 * single quotes (bash, zsh, PowerShell 7.3 and later); one in `prompt` becomes a typographic one. Claude Code may use this relay's tools without asking each time.
 *
 * On a public page the relay has no tools until the person allows the connection in the browser. Claude Code looks for them again but gives up
 * after some 15 seconds, so `prompt` has to tell it to wait. Codex reads the list once, when it starts, so its relay holds that list back until
 * the page is there, for up to a minute, and Codex is told to give the relay that long to start: by default it stops it sooner.
 */
export function startCommands(name: string, port: number, prompt: string, origin: string = pageOrigin()): { claude: string; codex: string } {
  const args = relayArgs(port, origin);
  const message = prompt.replaceAll("'", "’");
  const config = JSON.stringify({ mcpServers: { [name]: { command: "npx", args } } });
  return {
    // The prompt goes first: the options after it take any number of values and would swallow it.
    claude: `claude '${message}' --allowedTools mcp__${name} --mcp-config '${config}'`,
    codex: `codex -c 'mcp_servers.${name}={command="npx",args=${JSON.stringify([...args, "--wait-ms", "60000"])},startup_timeout_sec=70}' '${message}'`,
  };
}

/**
 * The command that adds the relay for good to each agent host under `name`; the host then runs it from npm by itself.
 */
export function connectCommands(name: string, port: number, origin: string = pageOrigin()): { claude: string; codex: string } {
  const add = `mcp add ${name} -- npx ${relayArgs(port, origin).join(" ")}`;
  return { claude: `claude ${add}`, codex: `codex ${add}` };
}

/**
 * Whether the browser still has to ask (`prompt`) or refuses (`denied`) to let this page reach programs on this computer; null when that is
 * not in the way. A connection held back this way fails exactly like a relay that is not running, so an app has to say which it is.
 */
export type LocalAccess = "prompt" | "denied" | null;

/**
 * Follow the browser's permission for a public page to reach programs on this computer (Chrome's local network access). Calls `changed` with
 * the state now and at every change, until the returned function is called. A local page needs no permission and a browser without it cannot
 * be asked: both report null.
 *
 * Do not connect again when it turns to allowed: the connection the browser held back goes through by itself, and a second one would cut it off
 * while the agent reads its tools. Codex reads them only once.
 */
export function watchLocalAccess(
  changed: (access: LocalAccess) => void,
  origin: string = pageOrigin(),
  permissions: Pick<Permissions, "query"> | undefined = globalThis.navigator?.permissions,
): () => void {
  let status: PermissionStatus | undefined;
  let stopped = false;
  const report = () => {
    if (!stopped) changed(!status || status.state === "granted" ? null : status.state);
  };
  void (async () => {
    if (permissions && !LOOPBACK_ORIGIN.test(origin))
      // Newer Chrome splits the permission; the page connects to 127.0.0.1, which is the loopback one.
      for (const name of ["loopback-network", "local-network-access"]) {
        try {
          status = await permissions.query({ name: name as PermissionName });
          break;
        } catch {
          // This browser does not know the name.
        }
      }
    if (status && !stopped) status.onchange = report;
    report();
  })();
  return () => {
    stopped = true;
    if (status) status.onchange = null;
  };
}
