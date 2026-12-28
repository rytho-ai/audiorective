import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { waitForBuild, desktopFormats, remoteRequest, checkDownload, counterpart } from "../src/build/remote";

const ref = (path: string, formats = "vst3-clap") =>
  "audiorective-windows/" + randomUUID() + "/" + formats + "/" + Buffer.from(path).toString("base64url");

it("passes a Unicode entry and only Windows desktop targets to the runner", () => {
  const entry = "instruments/Sky Bell & 星/plugin.ts";
  const formats = desktopFormats("windows", ["au", "clap", "vst3", "clap", "webclap"]);
  expect(remoteRequest("windows", ref(entry, formats), "tmp")).toMatchObject({ entry, formats: ["clap", "vst3"], installer: true });
  expect(() => desktopFormats("windows", ["webclap", "au"])).toThrow(/vst3 or clap/);
});

it("rejects unrelated branches, unsupported formats and paths outside checkout", () => {
  for (const branch of ["main", ref("a", "au"), ref("../plugin.ts"), ref("x/../plugin.ts"), ref("/plugin.ts"), ref("C:\\plugin.ts")])
    expect(() => remoteRequest("windows", branch, "tmp")).toThrow(/Remote build|Windows needs/);
});

it("only downloads from a successful run and reports the URL on failure", async () => {
  const run = { id: 1, path: "", head_sha: "", head_branch: "", html_url: "https://example.org/run", status: "completed", conclusion: "success" };
  const logs: string[] = [];
  await expect(
    waitForBuild(
      async () => run,
      (line) => logs.push(line),
    ),
  ).resolves.toBe(run);
  expect(logs).toEqual([run.html_url]);
  await expect(
    waitForBuild(
      async () => ({ ...run, conclusion: "cancelled" }),
      () => {},
    ),
  ).rejects.toThrow(run.html_url);
});

it("routes AU only to the Mac and excludes WebCLAP from both installers", () => {
  const formats = desktopFormats("macos", ["au", "webclap", "clap", "vst3"]);
  const branch = ref("src/星/plugin.ts", formats).replace("audiorective-windows", "audiorective-macos");
  expect(remoteRequest("macos", branch, "tmp")).toMatchObject({ entry: "src/星/plugin.ts", formats: ["au", "clap", "vst3"] });
  expect(() => remoteRequest("windows", branch, "tmp")).toThrow();
  expect(() => remoteRequest("macos", branch.replace("au-clap-vst3", "vst3-webclap"), "tmp")).toThrow();
  expect(() => desktopFormats("macos", ["au"])).toThrow();
});

it("checks the target-specific name and installer header before replacing a file", () => {
  const exe = "Sky Bell-2.4.1-Windows-x64.exe";
  const pkg = counterpart("macos", exe);
  expect(pkg).toBe("Sky Bell-2.4.1-macOS.pkg");
  expect(counterpart("windows", pkg)).toBe(exe);
  expect(() => counterpart("macos", pkg)).toThrow();
  const header = Buffer.alloc(64);
  header.write("xar!");
  header.writeUInt16BE(28, 4);
  header.writeUInt16BE(1, 6);
  header.writeBigUInt64BE(20n, 8);
  expect(() => checkDownload("macos", header)).not.toThrow();
  expect(() => checkDownload("windows", header)).toThrow();
  expect(() => checkDownload("macos", header.subarray(0, 32))).toThrow();
});
