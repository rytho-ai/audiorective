#!/bin/bash
# jk.sh module jack -> "x y" of the jack centre in the viewport
agent-browser --session modrack-p2 eval "(()=>{const e=document.querySelector('.jack[data-m=\"$1\"][data-j=\"$2\"]');if(!e)return 'none';const r=e.getBoundingClientRect();return Math.round(r.left+r.width/2)+' '+Math.round(r.top+r.height/2)})()" | tr -d '"'
