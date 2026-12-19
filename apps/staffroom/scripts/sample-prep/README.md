# Sample preparation

How `public/samples/` is made. Nothing here runs in the app; the results are committed. Python runs only through `uv`, in an environment outside the repository that has `numpy`, `scipy` and `soundfile` (for example `uv venv /tmp/sampleenv && uv pip install --python /tmp/sampleenv/bin/python numpy scipy soundfile`).

| Script              | What it does                                                                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `process.py`        | Cuts one instrument's source notes into looped mono FLACs: trims the lead-in, measures the pitch, searches a loop of whole cycles whose two ends match, bakes a 40 ms crossfade, levels the layers, writes `<out>/<inst>/<layer>/<root>.flac` and `<out>/<inst>_meta.json`. |
| `build_manifest.py` | Writes the instrument's entry (layers with their velocity ranges, roots, loop points, pitch error in cents) into `public/samples/manifest.json`. The velocity splits are in its `SPLITS` table.                                                                             |
| `verify.py`         | Re-measures the finished files from the files themselves (level and spectrum difference across the loop seam, drift, step at the seam) and lists the worst.                                                                                                                 |
| `pitch_survey.py`   | Prints the measured pitch of each source note, to check root labels before processing.                                                                                                                                                                                      |
| `lib.py`            | The pitch tracker (YIN) the others share.                                                                                                                                                                                                                                   |

## Clarinet and trumpet (VSCO-2 CE, CC0)

The sources are not in the repository (about 1 GB of WAV). Download them from https://github.com/sgossner/VSCO-2-CE : `Woodwinds/Clarinet/susLong` and `Brass/Trumpet/sus` (the non-vibrato sustains), then:

```sh
uv run --python 3.12 python process.py <dir with the clarinet wavs> <out> clarinet
uv run --python 3.12 python process.py <dir with the trumpet wavs> <out> trumpet
uv run --python 3.12 python build_manifest.py <out> ../../public/samples/manifest.json clarinet trumpet
cp -r <out>/clarinet <out>/trumpet ../../public/samples/
```

Credits and the licence note are in `public/samples/vsco-credits.md`. The pitch error of each file (`cents`, measured fundamental minus the root note) is in the manifest but is not applied: a sampler zone has no tuning, so the residual up to 5.3 cents (clarinet) and 7.8 cents (trumpet) stays.
