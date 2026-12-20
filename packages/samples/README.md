# @audiorective/samples

Imports dropped or picked audio files once, decodes them, and shares the decoded buffers with whatever needs them. Use it for a sample browser or any app where users bring their own audio.

## Install

Not on npm yet (`npm view @audiorective/samples` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/samples... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/samples @audiorective/core
```

## Example

```ts
import { SampleLibrary } from "@audiorective/samples";

declare const input: HTMLInputElement; // your <input type="file" multiple>

const library = new SampleLibrary(context);
library.output.connect(context.destination); // the audition route

const ids = await library.importFiles(input.files ? [...input.files] : []); // row IDs, in input order
console.log(library.state.value.rows); // per-file status: loading, ready or error

const id = ids[0];
if (id) {
  await library.preview(id); // audition independently of any transport
  const lease = library.acquire(id); // borrow the decoded AudioBuffer (read-only)
  console.log(lease.buffer.duration);
  lease.release();
}
```

## What's inside

- `SampleLibrary`: sequential file decoding, content-hash de-duplication and byte limits (`maxFileBytes`, `maxDecodedBytes`).
- `state`: one reactive store of rows, decoded bytes and preview status.
- `preview` and `stopPreview`: audition a ready sample; `acquire` and `release`: borrow its decoded PCM and give it back.

## Docs

- [Sample library guide](https://audiorective-showroom.vercel.app/docs/samples/)

Part of [audiorective](https://github.com/audiorective/audiorective).
