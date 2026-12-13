#!/bin/zsh
# Builds the Mac app and installs it to ~/Applications/Meal Companion.app, with the CLI linked at
# ~/.local/bin/meal-companion. Build products live in ~/Library/Developer/MealCompanion, outside
# the repo. The iPhone and Watch apps build from project.yml (XcodeGen); see README.md.
#
# Usage: ./build.sh            release build, install
#        ./build.sh --debug    debug build, install
#        ./build.sh --open     install, then quit the running copy and open the new one
set -euo pipefail
here=${0:A:h}
name="MealCompanion"
display="Meal Companion"
scratch="$HOME/Library/Developer/$name/build"
config=release
[[ " $* " == *" --debug "* ]] && config=debug

# Sign with an Apple Development certificate when there is one, else ad hoc (fine on your own Mac).
identity="${SIGN_IDENTITY:-}"
if [[ -z "$identity" ]]; then
  identity=$(security find-identity -v -p codesigning 2>/dev/null | grep -m1 -o '"Apple Development: [^"]*"' | tr -d '"' || true)
fi
[[ -n "$identity" ]] || identity=-

build_log=$(mktemp)
build_ok=1
swift build -c "$config" --package-path "$here" --scratch-path "$scratch" --product "$name" > "$build_log" 2>&1 || build_ok=0
grep -E "error|warning: |Build complete" "$build_log" | grep -v "^\[" || true
rm -f "$build_log"
[[ "$build_ok" == 1 ]] || { echo "build failed"; exit 1; }
bin="$(swift build -c "$config" --package-path "$here" --scratch-path "$scratch" --show-bin-path)/$name"
[[ -x "$bin" ]] || { echo "build failed: no binary at $bin"; exit 1; }
# swift build can report success while an edited file failed to compile. Catch that.
stale=$(find "$here/Sources" -name '*.swift' -newer "$bin" | head -1)
[[ -z "$stale" ]] || { echo "build failed: binary is older than $stale"; exit 1; }

app="$HOME/Applications/$display.app"
mkdir -p "$HOME/Applications"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$bin" "$app/Contents/MacOS/$name"
sed -e "s/__BUILD__/$(date +%Y%m%d%H%M)/" "$here/Info.plist.in" > "$app/Contents/Info.plist"
xattr -cr "$app"
codesign --force --sign "$identity" "$app" 2>&1 | grep -v "replacing existing signature" || true
echo "installed $app (signed: ${identity})"

# The binary is also the CLI and the MCP server.
mkdir -p "$HOME/.local/bin"
ln -sf "$app/Contents/MacOS/$name" "$HOME/.local/bin/meal-companion"
echo "linked ~/.local/bin/meal-companion"

if [[ " $* " == *" --open "* ]]; then
  osascript -e "quit app \"$display\"" 2>/dev/null || true
  sleep 0.5
  open "$app"
fi
