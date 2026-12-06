#!/bin/bash
# kc.sh module param -> "x y" of the control centre in the viewport
agent-browser --session modrack-p3 eval "(()=>{const e=document.querySelector('[data-m=\"$1\"] [data-p=\"$2\"]');if(!e)return 'none';const r=e.getBoundingClientRect();return Math.round(r.left+r.width/2)+' '+Math.round(r.top+r.height/2)})()" | tr -d '"'
