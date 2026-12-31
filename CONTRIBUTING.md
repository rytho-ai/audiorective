# Contributing to Audiorective

You can contribute on your own or with a coding agent. Write freely and use
whichever template prompts help.

- **For feedback**, we recommend [opening an issue](https://github.com/rytho-ai/audiorective/issues/new/choose).
  Report a bug, suggest a change or share a demo. For a demo, explain what to
  try and what feedback you want.
- **For a focused, tested change**, open a pull request (PR) against `main`.
  You never need an issue first.

Search open and closed [issues](https://github.com/rytho-ai/audiorective/issues?q=is%3Aissue)
and [PRs](https://github.com/rytho-ai/audiorective/pulls?q=is%3Apr) for related work.
If a thread already covers your idea, you can add new information there.

## Run a focused check

Find the package in the [package list](README.md#packages) and see how it fits
in the [architecture](docs/architecture.md). Follow the [repository conventions](AGENTS.md).
Use Node.js 22 and the pnpm version pinned in [package.json](package.json).
From the repository root, install dependencies and Chromium for browser tests.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
```

On Linux, add `--with-deps` before `chromium` to install system dependencies.
On a fresh checkout, warnings about a missing MCP `dist/cli.js` can appear
before the first build. They do not block this clock example.

```sh
pnpm --filter '@audiorective/clock...' --fail-if-no-match run build
pnpm --filter @audiorective/clock --fail-if-no-match run typecheck
pnpm --filter @audiorective/clock --fail-if-no-match run test --run tests/resume-lookahead.test.ts
```

The trailing `...` builds clock and its dependencies. If TypeScript reports
TS2307 for a workspace package, build the missing package first.
Look for the named test file and a passing test count in the output.

## Check affected consumers

When changing a shared API or behavior, test the packages and apps that use it.
A leading `...` selects clock and its dependents. Build the workspace first
because consumers can have other dependencies.

```sh
pnpm build
pnpm --filter '...@audiorective/clock' --fail-if-no-match list -r --depth -1
CI=true pnpm --filter '...@audiorective/clock' --fail-if-no-match --no-bail run test
```

These commands use a POSIX shell. Set `CI=true` to keep Vitest out of watch mode.
Use the actual package name for each change. In a linked Git worktree,
[change detection can select zero packages](https://github.com/rytho-ai/audiorective/issues/263)
even when code changed. Use explicit filters as above. Compare the list with
the consumers you expect and confirm each workspace with a test script reported
results. Investigate missing results before claiming a pass. See [CI](.github/workflows/ci.yml)
for repository-wide checks. For documentation links, run `pnpm check:doc-links`.

## Submit your work

Explain the problem and the change. For a bug, include steps to reproduce it,
expected and actual results, and the relevant versions and browser. Link related
work and report which checks ran, what passed or failed and what you could not test.

Remove private data from logs, audio and screenshots. If helping someone else,
get permission before posting, uploading or pushing. If you lack permission or
access, hand over a draft and explain what is missing. After posting, return
the link and check that the text and attachments are accessible.
