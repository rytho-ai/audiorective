#!/bin/bash
# each answer on the hidden cases, with a clean copy of the tool and the cases
cd $A; export PLUGIN_NATIVE=$W/packages/plugin/native
one() { d=$1; g=g-$d; rm -rf $g; mkdir $g; ln -s ../base/node_modules $g/node_modules; cp $W/experiments/rewrite/packed.mjs $g/c.mjs; cp $W/experiments/rewrite/compressor/{cases,hidden}.ts $g/; cp $d/compressor.ts $g/ 2>/dev/null || { echo "$d: no compressor.ts"; return; }
 (cd $g; timeout 100 node c.mjs compressor.ts hidden.ts --json > r.json 2> err); node -e '
 const r=JSON.parse(require("fs").readFileSync(process.argv[1]));const f=r.results.filter(x=>!x.ok);const w=k=>Math.max(...r.results.filter(x=>x.name.startsWith(k)&&x.js!=null).map(x=>x.js));
 console.log(process.argv[2]+": "+(r.results.length-f.length)+" of "+r.results.length+(r.refused?" REFUSED "+r.refused:"")+" | worst at rest "+w("rest").toFixed(0)+", moved "+w("moved").toFixed(0)+" dB, extremes "+w("extreme").toFixed(0)+(f.length?"\n   "+f.map(x=>x.name+" "+(x.says??(x.js===null?"not finite":x.js.toFixed(0)))+(x.c===null||x.c===undefined||x.c<=-100?"":" C "+x.c)).join("\n   "):""))' $g/r.json $d || head -3 $g/err; }
for d in ${@:-tool-1 tool-2 tool-3 bare-1 bare-2 bare-3}; do one $d & done; wait
