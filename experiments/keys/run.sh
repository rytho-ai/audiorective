#!/bin/bash
# usage: CHROME=<chromium> ./run.sh. The random tunes, the C, the control, then MidiToCv's own tests against the real class and the stand-in.
cd "$(dirname "$0")" && export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=$CHROME T=../../packages/midi
ln -sfn ../draw-synth/node_modules node_modules && node compare.mjs && node c.mjs && node control.mjs
rm node_modules && ln -s $T/node_modules node_modules && mkdir -p tests && cp $T/vitest.config.ts .
for t in real:../../../packages/midi/src/web replay:../web; do
  { sed "s#\"../src/web\"#\"${t#*:}\"#; s#\"../src\"#\"../../../packages/midi/src\"#" $T/tests/midi-to-cv.browser.test.ts; cat extra.txt; } > tests/${t%%:*}.browser.test.ts
  npx vitest run ${t%%:*} | grep -E "×|Tests |COST"
done
rm -r tests vitest.config.ts node_modules
