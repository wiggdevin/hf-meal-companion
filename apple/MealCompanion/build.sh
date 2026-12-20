#!/bin/zsh
# Builds and installs ~/Applications/Meal Companion.app and links ~/.local/bin/meal-companion.
# Usage: ./build.sh [--debug] [--open]
set -euo pipefail
here=${0:A:h}
name="MealCompanion"
display="Meal Companion"
scratch="$HOME/Library/Developer/$name/build"
config=release
[[ " $* " == *" --debug "* ]] && config=debug
sig_pat='"Apple Development: [^"]*"'
identity="${SIGN_IDENTITY:-$(security find-identity -v -p codesigning 2>/dev/null | grep -m1 -o "$sig_pat" | tr -d '"' || true)}"
[[ -n "$identity" ]] || identity=-
build_log=$(mktemp); build_ok=1
swift build -c "$config" --package-path "$here" --scratch-path "$scratch" --product "$name" > "$build_log" 2>&1 || build_ok=0
grep -E "error|warning: |Build complete" "$build_log" | grep -v "^\[" || true
rm -f "$build_log"
[[ "$build_ok" == 1 ]] || { echo "build failed"; exit 1; }
bin="$(swift build -c "$config" --package-path "$here" --scratch-path "$scratch" --show-bin-path)/$name"
[[ -x "$bin" ]] || { echo "build failed: no binary at $bin"; exit 1; }
stale=$(find "$here/Sources" -name '*.swift' -newer "$bin" | head -1)
[[ -z "$stale" ]] || { echo "build failed: binary is older than $stale"; exit 1; }
app="$HOME/Applications/$display.app"
rm -rf "$app"; mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$HOME/.local/bin"
cp "$bin" "$app/Contents/MacOS/$name"
sed -e "s/__BUILD__/$(date +%Y%m%d%H%M)/" "$here/Info.plist.in" > "$app/Contents/Info.plist"
xattr -cr "$app"
codesign --force --sign "$identity" "$app" 2>&1 | grep -v "replacing existing signature" || true
ln -sf "$app/Contents/MacOS/$name" "$HOME/.local/bin/meal-companion"
echo "installed $app (signed: ${identity}); linked ~/.local/bin/meal-companion"
[[ " $* " == *" --open "* ]] && { osascript -e "quit app \"$display\"" 2>/dev/null || true; sleep 0.5; open "$app"; }
