/** apps/agent-connect.ts, shared by the apps an agent can join; tested here because this app has a test runner. */
import { describe, expect, it } from "vitest";
import { connectCommands, startCommands, watchLocalAccess } from "../../agent-connect";

describe("connectCommands", () => {
  it("gives one command per agent that runs the relay from npm, with the port", () => {
    expect(connectCommands("staffroom", 7790, "http://127.0.0.1:5431")).toEqual({
      claude: "claude mcp add staffroom -- npx -y @audiorective/mcp@next --port 7790",
      codex: "codex mcp add staffroom -- npx -y @audiorective/mcp@next --port 7790",
    });
  });
  it("lets the relay accept a page that is not on this machine, and only then", () => {
    for (const local of ["http://localhost:5431", "http://127.0.0.1:8080", "http://[::1]:3000", "null"])
      for (const command of Object.values(connectCommands("staffroom", 7777, local))) expect(command).not.toContain("--allow-origin");
    for (const command of Object.values(connectCommands("staffroom", 7777, "https://example.com")))
      expect(command).toMatch(/--port 7777 --allow-origin https:\/\/example\.com$/);
  });
});

describe("startCommands", () => {
  /** The words a POSIX shell makes of a line that only uses single quotes. */
  const words = (line: string) => [...line.matchAll(/(?:'[^']*'|[^\s'])+/g)].map((m) => m[0].replaceAll("'", ""));
  const relay = ["-y", "@audiorective/mcp@next", "--port", "7790", "--allow-origin", "https://example.com"];

  it("starts Claude Code with the first message, then the relay", () => {
    const [command, prompt, ...options] = words(startCommands("staffroom", 7790, "Read the score.", "https://example.com").claude);
    expect([command, prompt]).toEqual(["claude", "Read the score."]);
    expect(options.slice(0, 3)).toEqual(["--allowedTools", "mcp__staffroom", "--mcp-config"]);
    expect(JSON.parse(options[3])).toEqual({ mcpServers: { staffroom: { command: "npx", args: relay } } });
  });

  it("starts Codex with a relay that waits for the page, then the first message", () => {
    const [command, flag, config, prompt] = words(startCommands("staffroom", 7790, "Read the score.", "https://example.com").codex);
    expect([command, flag, prompt]).toEqual(["codex", "-c", "Read the score."]);
    expect(config).toBe(`mcp_servers.staffroom={command="npx",args=${JSON.stringify([...relay, "--wait-ms", "60000"])},startup_timeout_sec=70}`);
  });

  it("keeps a first message with an apostrophe in one piece", () => {
    for (const line of Object.values(startCommands("staffroom", 7790, "Read what's open.", "https://example.com")))
      expect(words(line)).toContain("Read what’s open.");
  });
});

describe("watchLocalAccess", () => {
  const ORIGIN = "https://example.com";
  /** A browser that knows `names`, all in one permission whose state the test sets. */
  function browser(names: string[], first: PermissionState) {
    const status = { state: first, onchange: null as (() => void) | null };
    const asked: string[] = [];
    const query = async ({ name }: { name: string }) => {
      asked.push(name);
      if (!names.includes(name)) throw new TypeError(name);
      return status as unknown as PermissionStatus;
    };
    return { status, asked, permissions: { query } as unknown as Pick<Permissions, "query"> };
  }

  const watch = async (...args: Parameters<typeof watchLocalAccess>) => {
    const stop = watchLocalAccess(...args);
    await new Promise((done) => setTimeout(done));
    return stop;
  };

  it("follows the permission from asking to allowed", async () => {
    const { status, permissions } = browser(["loopback-network"], "prompt");
    const seen: unknown[] = [];
    await watch((access) => seen.push(access), ORIGIN, permissions);
    status.state = "denied";
    status.onchange?.();
    status.state = "granted";
    status.onchange?.();
    expect(seen).toEqual(["prompt", "denied", null]);
  });

  it("reports nothing more once stopped, even when the browser answers late", async () => {
    const { status, permissions } = browser(["loopback-network"], "prompt");
    const seen: unknown[] = [];
    const stop = await watch((access) => seen.push(access), ORIGIN, permissions);
    stop();
    expect(status.onchange).toBeNull();
    watchLocalAccess((access) => seen.push(access), ORIGIN, permissions)();
    await new Promise((done) => setTimeout(done));
    expect(seen).toEqual(["prompt"]);
    expect(status.onchange).toBeNull();
  });

  it("asks by the older name, and reports nothing in a browser that has neither", async () => {
    const seen: unknown[] = [];
    await watch((access) => seen.push(access), ORIGIN, browser(["local-network-access"], "prompt").permissions);
    await watch((access) => seen.push(access), ORIGIN, browser([], "prompt").permissions);
    expect(seen).toEqual(["prompt", null]);
  });

  it("does not ask on a page served from this computer", async () => {
    const { asked, permissions } = browser(["loopback-network"], "prompt");
    const seen: unknown[] = [];
    await watch((access) => seen.push(access), "http://localhost:5431", permissions);
    expect(seen).toEqual([null]);
    expect(asked).toEqual([]);
  });
});
