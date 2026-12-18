import assert from "node:assert/strict";
import { test } from "node:test";
import { renderIndex } from "./gen-app-index.mjs";

const catalog = [{ slug: "rig", title: "Classic Rig" }];
const guide = "# Classic Rig\n\n### Intro\n\n## Patterns to Explore\n\n### Restore a chain\n\n### Replace a pedal\n\n## Run locally\n\n### Install";

test("the catalog selects the README and only pattern headings become routes", () => {
  const index = renderIndex(catalog, (slug) => {
    assert.equal(slug, "rig");
    return guide;
  });
  assert.match(index, /^- \[Classic Rig\]\(\.\/apps\/rig\/README\.md\) — Restore a chain · Replace a pedal$/m);
  assert.doesNotMatch(index, /Intro|Install/);
  assert.notEqual(
    index,
    renderIndex(catalog, () => guide.replace("Replace a pedal", "Reorder pedals")),
  );
});
test("a missing section, empty section or repeated pattern cannot silently publish", () => {
  for (const text of ["# Classic Rig", "## Patterns to Explore\n## End\n### Other", guide.replace("Replace a pedal", "Restore a chain")]) {
    assert.throws(() => renderIndex(catalog, () => text), /rig/);
  }
});
