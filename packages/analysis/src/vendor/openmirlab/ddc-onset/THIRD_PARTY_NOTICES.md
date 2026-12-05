# JavaScript attribution

`spectral.js` reuses the MIT FFT from audiorective source commit
`399872077ae2800f98a53885e8662cb24c38da12`:
https://github.com/rytho-ai/audiorective/tree/399872077ae2800f98a53885e8662cb24c38da12/packages/analysis/src

Copyright (c) 2026 audiorective

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The DDC frontend, normalization and onset CNN originate from Chris Donahue's
MIT-licensed PyTorch port of Dance Dance Convolution (Donahue, Lipton and McAuley,
ICML 2017), commit `d02aad36297a90e00848c32f6492fad1b43b7912`:
https://github.com/chrisdonahue/ddc_onset

No Beat This! or madmom model is used. ONNX Runtime is supplied separately by
the host and retains its own MIT license and notices. The model and exact DSP
constants are downloaded separately; the JS source does not bundle their bytes.
