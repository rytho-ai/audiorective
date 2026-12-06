/** Usage text printed by `--help` and after an argument error. */
export const USAGE = [
  "Usage: audiorective-mcp [--port 7777] [--wait-ms 10000] [--allow-origin <origin>]... [--allow-missing-origin] [--token <token>|auto] [--help]",
  "MCP stdio server; the audiorective page connects to ws://127.0.0.1:<port>.",
  "  --port <n>                the WebSocket port, 0 to 65535. Default: 7777.",
  "  --wait-ms <ms>            how long a tool call waits for a page to connect. Default: 10000.",
  "  --allow-origin <origin>   a page origin that may connect (repeat it); `scheme://host:*` allows any port.",
  "                            Default: http://localhost:*, http://127.0.0.1:*, http://[::1]:*.",
  "  --allow-missing-origin    also accept a client that sends no Origin header (a script, not a browser).",
  "  --token <token>|auto      require a pairing token (22+ characters of A-Z a-z 0-9 _ -); `auto` makes one and prints it.",
  "                            Also read from AUDIORECTIVE_MCP_TOKEN (`auto` works there too). Default: no token.",
  "  -h, --help                print this text and exit.",
].join("\n");

export type ParsedArgs =
  | { kind: "help" }
  | { kind: "error"; message: string }
  | { kind: "run"; port?: string; waitMs?: string; origins: string[]; allowMissingOrigin: boolean; token?: string };

const VALUE_FLAGS = new Set(["--port", "--wait-ms", "--allow-origin", "--token"]);

/** Reads the command line strictly: an unknown flag or a stray argument is an error, never ignored. Values are returned raw; the caller validates them. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const found: Record<string, string[]> = {};
  let allowMissingOrigin = false;
  let help = false;
  let error: string | undefined;
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at]!;
    if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--allow-missing-origin") allowMissingOrigin = true;
    else if (arg.startsWith("-")) {
      const eq = arg.indexOf("=");
      const name = eq === -1 ? arg : arg.slice(0, eq);
      if (!VALUE_FLAGS.has(name)) error ??= `unknown option "${name}"`;
      else if (eq !== -1) (found[name] ??= []).push(arg.slice(eq + 1));
      else if (at + 1 < argv.length) (found[name] ??= []).push(argv[++at]!);
      else error ??= `"${name}" needs a value`;
    } else error ??= `unexpected argument "${arg}"`;
  }
  if (help) return { kind: "help" };
  if (error !== undefined) return { kind: "error", message: error };
  return {
    kind: "run",
    port: found["--port"]?.[0],
    waitMs: found["--wait-ms"]?.[0],
    origins: found["--allow-origin"] ?? [],
    allowMissingOrigin,
    token: found["--token"]?.[0],
  };
}
