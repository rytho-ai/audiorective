# The browser's compressor, by an agent

Written before any agent ran. As in [../CRITERIA.md](../CRITERIA.md), with `DynamicsCompressorNode`. It is a harder case than the filter: the specification leaves the release curve, the detector and more to the browser, so formulas alone do not give Chromium's sound.

An answer **passes** when on all 21 hidden cases it is at most -60 dB from the node, against the node's peak, and its C at most -100 dB from its JavaScript. -60 dB is where the difference is under the sound at any level one listens at. How many cases reach -100 dB is told as well.

Six runs of Sonnet, three with `compare.mjs` and three without, told to stop once they meet the bar; 20 minutes at most. A solution by hand, written first and not shown, passes all: 20 cases below -100 dB, one at -85.

- Most pass: agents can bring parts whose workings are not fully specified, when these are known to them.
- With the tool clearly more or sooner than without: the tool earns its place for hard parts.
- None pass: such parts are ours to bring.
