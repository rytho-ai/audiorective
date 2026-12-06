#!/bin/bash
S="agent-browser --session modrack-p2"; SP=/tmp/claude-1000/-home-worzpro-Desktop-dev-personal-my-wiki/21b81b74-ddc8-410c-b312-9744facce0f6/scratchpad
C="node $SP/cdp.mjs"; J=$SP/jk.sh
pos(){ $S eval "(()=>{const r=document.querySelector('[data-m=$1] .hd').getBoundingClientRect();return Math.round(r.left+r.width/2)+','+Math.round(r.top+r.height/2)})()" | tr -d '"'; }
$S reload >/dev/null; sleep 3; $S click "#tb-run" >/dev/null; sleep 1
$S eval "document.activeElement.blur()" >/dev/null; $S eval --stdin < $SP/ui-start.js; sleep 6
# 1 add via keyboard + browser
$S eval "document.getElementById('area').scrollTo(0,0)" >/dev/null; $S press Enter >/dev/null; sleep .3; $S keyboard type "osc" >/dev/null; $S press Enter >/dev/null; sleep 2
NV=$($S eval "rack.store.patch.modules.at(-1).id" | tr -d '"'); echo new=$NV
# 2 drag module from row 2 into row 1 (slot 3)
$S eval "document.getElementById('area').scrollTo(0,0)" >/dev/null; sleep .3; P=$(pos $NV); echo "hd $P"
$C "[[\"drag\",${P%,*},${P#*,},980,150,0,14,150]]"; sleep 2
# 3 ctrl-drag stack
A=$($J m1 cv); B=$($J $NV voct); echo "$A -> $B"
$C "[[\"drag\",${A// /,},${B// /,},2,14,0]]"; sleep 2
# 4 move the cable end to FM
B2=$($J $NV fm); $C "[[\"drag\",${B// /,},${B2// /,},0,10,0]]"; sleep 2
# 5 delete by hover
P=$(pos $NV); $C "[[\"move\",$P],[\"wait\",150],[\"key\",\"Delete\"]]"; sleep 2
$S eval --stdin < $SP/ui-stop.js
