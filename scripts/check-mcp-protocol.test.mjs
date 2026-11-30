// Fails when the bridge protocol strings that `@audiorective/mcp` and `@audiorective/daw` each keep a copy of drift apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The literal assigned to `const NAME = <literal>;` (exported or not) in a source file. */
function literal(file, name) {
  const text = readFileSync(join(root, file), "utf8");
  const m = text.match(new RegExp(`const ${name}\\s*(?::[^=]+)?=\\s*("[^"\\n]*"|\\d+)\\s*;`));
  assert.ok(m, `${name} not found in ${file}`);
  return m[1];
}

const pairs = [
  ["BRIDGE_PROTOCOL", "packages/mcp/src/security.ts", "packages/daw/src/mcp-policy.ts"],
  ["TOKEN_PROTOCOL_PREFIX", "packages/mcp/src/security.ts", "packages/daw/src/mcp-policy.ts"],
  ["REPLACED_CODE", "packages/mcp/src/index.ts", "packages/daw/src/mcp.ts"],
];

for (const [name, mcpFile, dawFile] of pairs) {
  test(`${name} is the same in @audiorective/mcp and @audiorective/daw`, () => {
    assert.equal(literal(dawFile, name), literal(mcpFile, name), `${dawFile} drifted from ${mcpFile}`);
  });
}
