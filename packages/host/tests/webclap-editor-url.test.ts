import { describe, expect, it } from "vitest";
import { editorUrl } from "../src/editor-url";

const bundle = "https://example.com/plugin/a.wclap";

describe("editorUrl", () => {
  it.each([
    ["/ui/index.html", `${bundle}/ui/index.html`],
    ["ui/index.html", `${bundle}/ui/index.html`],
    ["file:///html/index.html", `${bundle}/html/index.html`],
    ["/index.html?skin=dark#a", `${bundle}/index.html?skin=dark#a`],
    ["https://other.example/editor", "https://other.example/editor"],
  ])("%s", (uri, address) => {
    expect(editorUrl(bundle, uri)).toBe(address);
  });
});
