import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundlePage, inlinePage, licensesOf } from "../src/build/page";

describe("the page of a window", () => {
  let dir = "";
  const write = async (files: Record<string, string>) => {
    for (const [name, text] of Object.entries(files)) {
      await mkdir(join(dir, name, ".."), { recursive: true });
      await writeFile(join(dir, name), text);
    }
  };
  const page = async (html: string) => (await writeFile(join(dir, "page.html"), html), inlinePage(join(dir, "page.html")));
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "audiorective-page-"));
    await write({
      "style.css": "b { color: red }",
      "main.js": 'document.title = "<img src=here.png>";',
      "far.css": '@font-face { font-family: Far; src: url("https://example.com/far.woff2") }',
      "a/font.woff2": "one",
      "a/font-LICENSE.txt": "the license of a",
      "b/font.woff2": "two",
      "b/font-LICENSE.txt": "the license of b",
      "fonts.css": '@font-face { font-family: A; src: url("./a/font.woff2") } @font-face { font-family: B; src: url("./b/font.woff2") }',
    });
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it.each([
    `<link rel="stylesheet" href="./style.css">`,
    `<link href="style.css" rel="stylesheet" />`,
    `<link rel='stylesheet' href='./style.css'>`,
    `<LINK REL=stylesheet HREF=style.css>`,
  ])("takes in %s", async (link) => {
    expect(await page(`<head>${link}</head><body></body>`)).toMatch(/^<head><style>b\{color:red\}\s*<\/style><\/head><body><\/body>$/);
  });
  it.each([`<script type="module" src="./main.js"></script>`, `<script src=main.js></script>`, `<script type='module' src='./main.js'>\n</script>`])(
    "takes in %s",
    async (script) => {
      const html = await page(`<body>${script}<p>1</p></body>`);
      expect(html).toMatch(/^<body><p>1<\/p><script>[^]*document\.title[^]*<\/script><\/body>$/);
    },
  );
  it("leaves the tab icon out, whatever is in it", async () => {
    const drawn = `<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><text y='.9em'>o</text></svg>">`;
    expect(await page(`<head>${drawn}<link rel="shortcut icon" href="/f.ico"><link href='t.png' rel='apple-touch-icon'></head>`)).toBe(
      "<head></head>",
    );
  });
  it.each([
    [`<link rel="stylesheet" href="https://example.com/a.css">`, "https://example.com/a.css"],
    [`<script src='//example.com/a.js'></script>`, "//example.com/a.js"],
    [`<script type="module" src="/src/main.ts"></script>`, "/src/main.ts"],
    [`<img alt="" src="cat.png">`, "cat.png"],
    [`<link rel="stylesheet" href="far.css">`, "https://example.com/far.woff2"],
  ])("refuses %s", async (tag, address) => {
    await expect(page(`<body>${tag}</body>`)).rejects.toThrow(`"${address}" stays outside the page`);
  });
  it("refuses a script in the page that imports a file", async () => {
    await expect(page(`<script type="module">import "./main.js";</script>`)).rejects.toThrow('imports "./main.js". Move it to a file');
    await expect(page(`<script type="module">import { a } from './main.js'</script>`)).rejects.toThrow('imports "./main.js"');
    expect(await page(`<script>console.log("import me");</script>`)).toContain("import me");
  });
  it("finds the license of every font, also of two with one name", async () => {
    await writeFile(join(dir, "page.html"), `<link rel="stylesheet" href="fonts.css">`);
    const { files } = await bundlePage(join(dir, "page.html"));
    expect(await licensesOf(files)).toEqual([
      ["font", "the license of a"],
      ["font", "the license of b"],
    ]);
  });
});
