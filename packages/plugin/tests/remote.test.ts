import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { waitForBuild, windowsFormats, windowsRequest } from "../src/build/remote";

const ref = (path: string, formats = "vst3-clap") =>
  "audiorective-windows/" + randomUUID() + "/" + formats + "/" + Buffer.from(path).toString("base64url");

it("passes a Unicode entry and only Windows desktop targets to the runner", () => {
  const entry = "instruments/Sky Bell & 星/plugin.ts";
  const formats = windowsFormats(["au", "clap", "vst3", "clap", "webclap"]);
  expect(windowsRequest(ref(entry, formats), "tmp")).toMatchObject({ entry, formats: ["clap", "vst3"], installer: true });
  expect(() => windowsFormats(["webclap", "au"])).toThrow(/vst3 or clap/);
});

it("rejects unrelated branches, unsupported formats and paths outside checkout", () => {
  for (const branch of ["main", ref("a", "au"), ref("../plugin.ts"), ref("x/../plugin.ts"), ref("/plugin.ts"), ref("C:\\plugin.ts")])
    expect(() => windowsRequest(branch, "tmp")).toThrow(/Windows build/);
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
