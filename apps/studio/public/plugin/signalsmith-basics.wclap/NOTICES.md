# Signalsmith Basics for WebCLAP

Signalsmith Basics by Signalsmith Audio / Geraint Luff: a small set of free effects (including the Chorus and the
Frequency Shifter, CLAP IDs `uk.co.signalsmith.basics.chorus` and `uk.co.signalsmith.basics.freq-shifter`), built as a
WebCLAP bundle.

- Plug-ins: https://github.com/Signalsmith-Audio/basics
- WebCLAP build: https://github.com/WebCLAP/examples/tree/dfb8220af7ce45bb0ab46baf8a37235f946703b3/signalsmith-basics
  (`basics.wclap.tar.gz`, sha256 `79fff879aca3aff7042344fff1ae905230a63e7bc30a2faac8cea72b640ff9a2`)
- `module.wasm`: 651077 bytes, sha256 `68f0fd2649d25ceb28d8623e0ac1d9754b76c98a16bc0933196f07ebbeced11f`, unmodified
  from the archive.
- Omitted: the archive's `html/` folder (the plug-in's own web UI); the studio draws its own parameter controls.

## License

The bundle is licensed under the **MIT License** (`LICENSE`, copied from the WebCLAP examples folder), copyright
2022-2025 Signalsmith Audio / Geraint Luff. The compiled module may also contain other MIT-licensed code (the CLAP
headers and the WebCLAP WASI shim); the upstream archive does not list its build-time dependencies, so none are
attributed here beyond the licence the upstream folder ships.

## License text

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation
> the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
> to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of
> the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
> THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
> CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
> IN THE SOFTWARE.
