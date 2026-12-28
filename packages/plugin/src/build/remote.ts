import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import type { PluginFormat } from "./index";

const exec = promisify(execFile);
type Target = "windows" | "macos";
const workflowFor = (os: Target) => ".github/workflows/audiorective-" + os + ".yml";
const command = async (cwd: string, tool: string, ...args: string[]) =>
  (await exec(tool, args, { cwd, timeout: 120000, env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" } })).stdout.trim();

export async function setupRemote(os: Target, folder: string) {
  const workflow = workflowFor(os);
  const template = join(folder, basename(workflow));
  const root = await command(process.cwd(), "git", "rev-parse", "--show-toplevel");
  const file = join(root, workflow);
  await mkdir(dirname(file), { recursive: true });
  await copyFile(template, file, constants.COPYFILE_EXCL);
  console.log("Commit and push " + workflow + " with your plugin before using --target all.");
}

export function desktopFormats(os: Target, formats: readonly PluginFormat[]) {
  const selected = [...new Set(formats.filter((f) => f === "vst3" || f === "clap" || (os === "macos" && f === "au")))];
  if (!selected.some((f) => f !== "au")) throw new Error("Windows needs vst3 or clap in --formats");
  return selected.join("-");
}

export async function prepareRemote(os: Target, entry: string, formats: readonly PluginFormat[]) {
  const workflow = workflowFor(os);
  const target = desktopFormats(os, formats);
  const file = await realpath(entry);
  const root = await command(dirname(file), "git", "rev-parse", "--show-toplevel");
  const git = (...args: string[]) => command(root, "git", ...args);
  const path = relative(root, file).split(sep).join("/");
  const branch = await git("branch", "--show-current");
  const sha = await git("rev-parse", "HEAD");
  const url = await git("remote", "get-url", "--push", "origin");
  const repo = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1];
  if (!repo || !branch) throw new Error("Remote build needs a branch with a GitHub origin");
  if (!(await git("ls-files", "--", workflow))) throw new Error("Remote build needs setup-" + os + " first");
  if (!(await git("--literal-pathspecs", "ls-files", "--", path)) || (await git("status", "--porcelain", "--untracked-files=no")))
    throw new Error("Remote build needs a committed entry and clean tracked files");
  const api = (...args: string[]) => command(root, "gh", "api", "--hostname", "github.com", ...args);
  const base = "repos/" + repo;
  if ((await api(base + "/git/ref/heads/" + branch.split("/").map(encodeURIComponent).join("/"), "--jq", ".object.sha")) !== sha)
    throw new Error("Remote build needs the current branch pushed to origin");
  const ref = "audiorective-" + os + "/" + randomUUID() + "/" + target + "/" + Buffer.from(path).toString("base64url");
  return async (local: string, log: (line: string) => void) => {
    if ((await git("rev-parse", "HEAD")) !== sha || (await git("status", "--porcelain", "--untracked-files=no")))
      throw new Error("Remote build needs unchanged sources after the local build");
    log("Requesting " + os + " build on " + repo + " at " + sha + " via " + ref);
    await git("push", "origin", sha + ":refs/heads/" + ref);
    try {
      const run = await waitForBuild(async () => {
        const result = JSON.parse(await api(base + "/actions/runs?event=push&branch=" + encodeURIComponent(ref)));
        return result.workflow_runs.find((r: Run) => r.path === workflow && r.head_sha === sha && r.head_branch === ref);
      }, log);
      const out = dirname(local);
      const stage = await mkdtemp(join(out, "." + os + "-"));
      try {
        await command(root, "gh", "run", "download", String(run.id), "--repo", "github.com/" + repo, "--name", os + "-installer", "--dir", stage);
        const destination = counterpart(os, local);
        const source = join(stage, basename(destination));
        checkDownload(os, await readFile(source));
        await rename(source, destination);
        return destination;
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    } finally {
      try {
        if ((await api(base + "/git/ref/heads/" + ref, "--jq", ".object.sha")) === sha) await git("push", "origin", "--delete", "refs/heads/" + ref);
      } catch {
        log("Check the temporary branch on GitHub and remove it if still present: " + ref);
      }
    }
  };
}

interface Run {
  id: number;
  path: string;
  head_sha: string;
  head_branch: string;
  html_url: string;
  status: string;
  conclusion: string | null;
}

export async function waitForBuild(find: () => Promise<Run | undefined>, log: (line: string) => void) {
  const started = Date.now();
  let url = "";
  for (;;) {
    const run = await find();
    if (run && !url) {
      url = run.html_url;
      log(url);
    }
    if (run?.status === "completed") {
      if (run.conclusion !== "success") throw new Error("Remote build failed at " + url);
      return run;
    }
    if (Date.now() - started > (url ? 30 : 2) * 60000) throw new Error("Remote build timed out. Check GitHub Actions " + url);
    await delay(url ? 15000 : 5000);
  }
}

export function counterpart(os: Target, local: string) {
  const suffix = os === "macos" ? "-Windows-x64.exe" : "-macOS.pkg";
  if (!local.endsWith(suffix)) throw new Error("Remote build needs the local installer path");
  return local.slice(0, -suffix.length) + (os === "macos" ? "-macOS.pkg" : "-Windows-x64.exe");
}

export function checkDownload(os: Target, bytes: Buffer) {
  if (os === "macos") {
    // A flat package starts with a XAR header and a compressed table of contents.
    if (
      bytes.length >= 28 &&
      bytes.toString("utf8", 0, 4) === "xar!" &&
      bytes.readUInt16BE(4) === 28 &&
      bytes.readUInt16BE(6) === 1 &&
      bytes.readBigUInt64BE(8) > 0n &&
      bytes.readBigUInt64BE(8) < BigInt(bytes.length - 28)
    )
      return;
  } else if (
    bytes.length >= 64 &&
    bytes.readUInt16LE(0) === 0x5a4d &&
    bytes.toString("hex", bytes.readUInt32LE(60), bytes.readUInt32LE(60) + 4) === "50450000"
  )
    return;
  throw new Error("Remote build returned an invalid installer");
}

export function remoteRequest(os: Target, ref: string, temp: string) {
  const match = /^audiorective-(windows|macos)\/[a-f0-9-]{36}\/([a-z0-9-]+)\/([\w-]+)$/.exec(ref);
  if (!match || match[1] !== os || !temp) throw new Error("Remote build needs a valid Actions request");
  const formats = match[2]!.split("-") as PluginFormat[];
  if (desktopFormats(os, formats) !== match[2]) throw new Error("Remote build needs valid desktop formats");
  const entry = Buffer.from(match[3]!, "base64url").toString();
  if (!entry || /[\\:\p{Cc}]/u.test(entry) || entry.split("/").some((part) => !part || part === "." || part === ".."))
    throw new Error("Remote build needs a repository-relative entry");
  return { entry, formats, installer: true, outDir: join(temp, "audiorective-out") };
}
