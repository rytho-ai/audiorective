import assert from "node:assert/strict";
import { test } from "node:test";
import { renderGuide, renderIndex } from "./gen-app-index.mjs";

const catalog = [{ slug: "rig", title: "Classic Rig" }];
const guide = "# Classic Rig\n\n### Intro\n\n## Patterns to Explore\n\n### Restore a chain\n\n### Replace a pedal\n\n## Run locally\n\n### Install";

test("the catalog selects the README and only pattern headings become routes", () => {
  const index = renderIndex(catalog, (slug) => {
    assert.equal(slug, "rig");
    return guide;
  });
  assert(index.includes("[Restore a chain](./apps/rig/README.md#restore-a-chain) · [Replace a pedal](./apps/rig/README.md#replace-a-pedal)"));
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

test("installed guides keep implementation text and local links without showroom assets", () => {
  const source =
    "# Rig\n\n![preview](../web/rig.jpg)\n\n## Built with Audiorective\n\n## How it works\n\n## Patterns to Explore\n\n### Patch\n\n[Chain](../../docs/effects-mixing.md#effectchain) · [Board](./src/board.ts)\n\n## Run locally\n\nLaunch";
  const guide = renderGuide("rig", source);
  assert(guide.includes("[Chain](../../effects-mixing.md#effectchain) · [Board](./src/board.ts)"));
  assert.doesNotMatch(guide, /preview|Launch/);
  assert.throws(() => renderGuide("rig", source.replace("Run locally", "Setup")), /rig/);
});
