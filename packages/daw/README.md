# @audiorective/daw

A small audio and MIDI project model with browser playback and save/open of `.dawproject` files. Use it to build a DAW-style editor. A tool can also use it to read and write projects in Node, with no audio at all.

## Install

Not on npm yet (`npm view @audiorective/daw` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/daw... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/daw @audiorective/core
```

## Example

```ts
import { Project } from "@audiorective/daw/project";
import { saveDawProject, openDawProject } from "@audiorective/daw/dawproject";

const project = new Project({ title: "Demo", bpm: 120, signature: [4, 4] });
project.addTrack("Keys", "midi");
project.addTrack("Mic", "audio");

const bytes = saveDawProject(project); // a .dawproject ZIP
const { project: reopened, warnings } = openDawProject(bytes);
project.dispose();
reopened.dispose();
```

## What's inside

- `/project`: `Project`, tracks, clips, tempo map and edits (Node or browser, no `AudioContext`).
- `/dawproject`: the `.dawproject` codec (Node or browser, no `AudioContext`).
- `/runtime`: `Workspace`, which plays a project through a caller-owned `AudioContext`.
- `/selection`: shared selection state; `/mcp`: agent tools for a workspace (see `@audiorective/mcp`).
- `/score`: a notation editor's data inside a song (marks, key, repeats, parts), its agent operations and MusicXML in and out, on the rules of `@audiorective/score`.
- The root entry re-exports the four and adds `openWorkspace` and `saveWorkspace`.

## Docs

- [DAW guide](https://audiorective-showroom.vercel.app/docs/daw/)
- [Score in a song](https://audiorective-showroom.vercel.app/docs/daw-score/)
- [DAWproject support](https://audiorective-showroom.vercel.app/docs/dawproject-support/)

Part of [audiorective](https://github.com/audiorective/audiorective).
