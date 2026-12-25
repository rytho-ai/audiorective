#!/bin/bash
# Builds the VST3 and the AU on a Mac, checks the sound, installs both for this user and runs Apple's validator.
#   ./build-mac.sh             build, check, install, validate
#   ./build-mac.sh --no-install   build and check only
#   ./build-mac.sh --remove    take the installed plugins away again
set -euo pipefail
cd "$(dirname "$0")"
NAMES=("Audiorective Probe Synth" "Mochi")
CODES=(Arps Moch)
PLUGINS="$HOME/Library/Audio/Plug-Ins"
say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

[ "$(uname)" = Darwin ] || stop "this script is for macOS"
if [ "${1:-}" = --remove ]; then
  for n in "${NAMES[@]}"; do rm -rf "$PLUGINS/VST3/$n.vst3" "$PLUGINS/Components/$n.component"; done
  echo "removed"; exit 0
fi
case "${1:-}" in "" | --no-install) ;; *) stop "unknown option $1" ;; esac
xcode-select -p >/dev/null 2>&1 || stop "Apple's compiler is missing. Run: xcode-select --install"
command -v cmake >/dev/null || stop "cmake is missing. Run: brew install cmake"

say "Fetching the SDKs (first time only)"
SDKS="$PWD/build/sdks"; mkdir -p "$SDKS"
fetch() { # folder, repository, commit
  if [ "$(git -C "$SDKS/$1" rev-parse HEAD 2>/dev/null || true)" = "$3" ] && [ -f "$SDKS/$1/.complete" ]; then return; fi
  echo "$1"; rm -rf "${SDKS:?}/$1"; git init -q "$SDKS/$1"
  git -C "$SDKS/$1" fetch -q --depth 1 "https://github.com/$2" "$3"
  git -C "$SDKS/$1" -c advice.detachedHead=false checkout -q FETCH_HEAD
}
fetch clap free-audio/clap e0657772aac32bb40ab383d9bc2e342ee77aab6a                  # 1.2.11
fetch clap-wrapper free-audio/clap-wrapper c3a2531a5e66572b4246fc64271e2103d0de37bb  # v0.18.0
fetch AudioUnitSDK apple/AudioUnitSDK 53a9a2008aae7fb1b0a9f093dd523b9b12f6c0d9       # 1.1.0
fetch vst3sdk-pinned steinbergmedia/vst3sdk 9fad9770f2ae8542ab1a548a68c1ad1ac690abe0 # v3.8.0_build_66
if [ ! -f "$SDKS/vst3sdk-pinned/.complete" ]; then
  git -C "$SDKS/vst3sdk-pinned" config submodule.fetchJobs 3
  git -C "$SDKS/vst3sdk-pinned" -c remote.origin.url=https://github.com/steinbergmedia/vst3sdk submodule update -q --init --depth 1 base pluginterfaces public.sdk
fi
for s in clap clap-wrapper AudioUnitSDK vst3sdk-pinned; do touch "$SDKS/$s/.complete"; done

say "Checking the sound"
mkdir -p build
cc -std=c11 -O3 -ffp-contract=off -w -Iplugin -Iplugin/gen/src -I"$SDKS/clap/include" -o build/render test/render.c -lm
build/render test/notes.txt test/reference.f32

say "Building"
LOG="$PWD/build/mac.log"
{ cmake -S . -B build/mac -DSDKS="$SDKS" -DCMAKE_BUILD_TYPE=Release && cmake --build build/mac --parallel 6; } >"$LOG" 2>&1 || { grep -iE "error" "$LOG" | head -20; stop "the build failed; the whole log is $LOG"; }
OUT="build/mac/out"
for n in "${NAMES[@]}"; do for p in "$n.vst3" "$n.component"; do
  [ -d "$OUT/$p" ] || stop "$p was not built; see $LOG"
  codesign --force --deep --sign - "$OUT/$p"
  codesign --verify --strict "$OUT/$p"
  echo "built $p"
done; done
if [ "${1:-}" = --no-install ]; then echo "in $PWD/$OUT"; exit 0; fi

say "Installing for this user"
mkdir -p "$PLUGINS/VST3" "$PLUGINS/Components"
for n in "${NAMES[@]}"; do
  rm -rf "$PLUGINS/VST3/$n.vst3" "$PLUGINS/Components/$n.component"
  cp -R "$OUT/$n.vst3" "$PLUGINS/VST3/"
  cp -R "$OUT/$n.component" "$PLUGINS/Components/"
done
killall -9 AudioComponentRegistrar 2>/dev/null || true # so macOS sees the new AU at once
sleep 2

say "Apple's validator (auval)"
for c in "${CODES[@]}"; do
  if auval -v aumu "$c" Ryto >"build/auval-$c.log" 2>&1; then echo "$c: AU VALIDATION SUCCEEDED"; else tail -25 "build/auval-$c.log"; stop "auval failed for $c; the whole log is $PWD/build/auval-$c.log"; fi
done

say "Done"
echo "Restart your DAW, rescan plugins, and add \"Mochi\" or \"Audiorective Probe Synth\" (Rytho). On a Mac they show the DAW's own sliders for now."
echo "To take it away again: ./build-mac.sh --remove"
