#!/bin/bash
# Pack a universal instrument pair for the current user's standard plugin folders.
set -euo pipefail
src=${1:?usage: mac.sh BUILD_DIR OUTPUT_DIR}
out=${2:?missing output directory}
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root="$work/root"
stage() {
  local folder=$1 suffix=$2 name bundle
  mkdir -p "$root/$folder"
  for name in Mochi 'Draw Synth'; do
    bundle="$src/$name.$suffix"
    test -s "$bundle/Contents/Resources/LICENSES.txt"
    lipo "$bundle/Contents/MacOS/$name" -verify_arch arm64 x86_64
    codesign --verify --strict "$bundle"
    ditto --norsrc --noextattr "$bundle" "$root/$folder/$name.$suffix"
  done
}
stage Components component
stage VST3 vst3
stage CLAP clap
# Never relocate the payload to a previously registered build directory.
printf '%s\n' '<plist version="1.0"><array/></plist>' > "$work/components.plist"
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$src/Mochi.component/Contents/Info.plist")
id=ai.rytho.audiorective.instruments
pkgbuild --root "$root" --component-plist "$work/components.plist" --identifier "$id" \
  --version "$version" --install-location /Library/Audio/Plug-Ins "$work/instruments.pkg"
cat >"$work/distribution.xml" <<XML
<installer-gui-script minSpecVersion="2">
  <title>Audiorective — Mochi and Draw Synth</title>
  <options customize="never" hostArchitectures="arm64,x86_64"/>
  <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/>
  <choices-outline><line choice="instruments"/></choices-outline>
  <choice id="instruments" title="Mochi and Draw Synth (AU, VST3, CLAP)">
    <pkg-ref id="$id"/>
  </choice>
  <pkg-ref id="$id" version="$version" onConclusion="none">instruments.pkg</pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$work/distribution.xml" --package-path "$work" "$out/Audiorective-macOS.pkg"
