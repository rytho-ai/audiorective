#!/bin/bash
# webclap/build.sh <zig> <clap SDK folder>: Mochi's plugin code as a WebCLAP bundle, build/mochi.wclap. <zig> may be "python -m ziglang".
cd "$(dirname "$0")/.."; mkdir -p build/mochi.wclap
F="--target=wasm32-wasi -O3 -ffp-contract=off -msimd128 -w -Iplugin -Iplugin/gen/mochi -I$2/include"
$1 cc $F -std=gnu11 -c -o build/wclap-plugin.o plugin/plugin.c && $1 c++ $F -std=c++17 -fno-exceptions -c -o build/wclap-entry.o plugin/entry.cpp &&
$1 cc --target=wasm32-wasi -mexec-model=reactor -O3 -s -o build/mochi.wclap/module.wasm build/wclap-plugin.o build/wclap-entry.o -Wl,--export=clap_entry -Wl,--export=malloc -Wl,--export=free -Wl,--export-table -Wl,--growable-table && ls -l build/mochi.wclap
