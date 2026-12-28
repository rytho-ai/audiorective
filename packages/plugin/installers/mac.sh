#!/bin/bash
# Pack a universal instrument or the example pair for the current user's standard plugin folders.
set -euo pipefail
src=${1:?usage: mac.sh BUILD_DIR OUTPUT_DIR}
out=${2:?missing output directory}
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
root="$work/root"
if [[ $# -eq 2 ]]; then
  names=(Mochi 'Draw Synth')
  title='Audiorective — Mochi and Draw Synth'
  id=ai.rytho.audiorective.instruments
  version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$src/Mochi.component/Contents/Info.plist")
  file=Audiorective-macOS.pkg
  formats=(au vst3 clap)
else
  id="$3.installer"
  names=("$4")
  version=$5
  title=$6 # XML-escaped by the build
  file=installer.pkg
  shift 6
  formats=("$@")
fi
stage() {
  local folder=$1 suffix=$2 name bundle
  mkdir -p "$root/$folder"
  for name in "${names[@]}"; do
    bundle="$src/$name.$suffix"
    test -s "$bundle/Contents/Resources/LICENSES.txt"
    lipo "$bundle/Contents/MacOS/$name" -verify_arch arm64 x86_64
    codesign --verify --strict "$bundle"
    ditto --norsrc --noextattr "$bundle" "$root/$folder/$name.$suffix"
  done
}
for format in "${formats[@]}"; do
  case "$format" in
    au) stage Components component ;;
    vst3) stage VST3 vst3 ;;
    clap) stage CLAP clap ;;
    *) exit 2 ;;
  esac
done
# Never relocate the payload to a previously registered build directory.
printf '%s\n' '<plist version="1.0"><array/></plist>' > "$work/components.plist"
pkgbuild --root "$root" --component-plist "$work/components.plist" --identifier "$id" \
  --version "$version" --install-location /Library/Audio/Plug-Ins "$work/instruments.pkg"
cat >"$work/distribution.xml" <<XML
<installer-gui-script minSpecVersion="2">
  <title>$title</title>
  <options customize="never" hostArchitectures="arm64,x86_64"/>
  <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/>
  <choices-outline><line choice="instruments"/></choices-outline>
  <choice id="instruments">
    <pkg-ref id="$id"/>
  </choice>
  <pkg-ref id="$id" version="$version" onConclusion="none">instruments.pkg</pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$work/distribution.xml" --package-path "$work" "$out/$file"
