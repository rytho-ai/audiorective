import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseArgs, USAGE } from "../src/cli-args";

describe("parseArgs", () => {
  it("reads every option in both `--name value` and `--name=value` forms", () => {
    const parsed = parseArgs([
      "--port",
      "7792",
      "--wait-ms=500",
      "--allow-origin",
      "https://a.test",
      "--allow-origin=https://b.test",
      "--allow-missing-origin",
      "--token=abc",
    ]);
    expect(parsed).toEqual({
      kind: "run",
      port: "7792",
      waitMs: "500",
      origins: ["https://a.test", "https://b.test"],
      allowMissingOrigin: true,
      token: "abc",
    });
  });

  it("returns defaults for no arguments", () => {
    expect(parseArgs([])).toEqual({ kind: "run", port: undefined, waitMs: undefined, origins: [], allowMissingOrigin: false, token: undefined });
  });

  it("recognises --help and -h", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["-h"])).toEqual({ kind: "help" });
  });

  it("names an unknown flag, including a single-dash typo of a real one", () => {
    expect(parseArgs(["-port", "7792"])).toEqual({ kind: "error", message: 'unknown option "-port"' });
    expect(parseArgs(["-help"])).toEqual({ kind: "error", message: 'unknown option "-help"' });
    expect(parseArgs(["--prot=1"])).toEqual({ kind: "error", message: 'unknown option "--prot"' });
  });

  it("rejects a stray argument and a missing value", () => {
    expect(parseArgs(["7792"])).toEqual({ kind: "error", message: 'unexpected argument "7792"' });
    expect(parseArgs(["--port"])).toEqual({ kind: "error", message: '"--port" needs a value' });
  });

  it("does not mistake a flag's value for a flag", () => {
    expect(parseArgs(["--token", "-abc_def"])).toMatchObject({ kind: "run", token: "-abc_def" });
  });
});

// The built CLI; CI builds every package before it tests (`pnpm -r run build`).
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
function run(...args: string[]) {
  expect(existsSync(cli), "build first: pnpm --filter @audiorective/mcp build").toBe(true);
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 15_000 });
}

describe("audiorective-mcp command line", () => {
  it("exits non-zero on an unknown flag, naming it and printing the usage to stderr", () => {
    const r = run("-port", "7792");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('unknown option "-port"');
    expect(r.stderr).toContain(USAGE);
    expect(r.stdout).toBe("");
  });

  it.each(["--help", "-h"])("%s prints the usage to stdout and exits 0 without starting a relay", (flag) => {
    const r = run(flag);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(USAGE);
    expect(r.stderr).toBe("");
  });
});
