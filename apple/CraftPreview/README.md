# Craft Preview for iPhone

This internal WebKit app opens the Studio's Craft prototype with the same synthetic accounts as the MacBook. Choose **Open demo account → Train → Start ride**, or **Endurance plan → Cycling**. The web session records time, pauses, effort and the distance you enter. Use **Log ride** for a past ride.

For GPS instead, open the separate [Craft Routes app](../CraftRoutes/README.md) and choose **Start ride**. Keep real routes on the phone. Never upload private coordinates to the shared demo. Starting both recorders creates two activities.

## Run the private preview

Keep Tailscale online on both devices. The Studio needs the [local Craft stack](../../docs/plans/2026-12-13-craft-spine.md) and the dev server on port 3524 in this worktree. On the Studio, the following steps create a private build folder outside the repo. Use the same folder to restart the preview. Never copy the private key to the device or into the source tree.

From the worktree root, with Xcode, XcodeGen, OpenSSL 3+ and a development team configured, build a new installation.

```sh
umask 077
out=$(mktemp -d "$HOME/Library/Developer/MealCompanion/craft-preview.XXXXXX")
cp -R apple/CraftPreview/App apple/CraftPreview/project.yml apple/MealCompanion/Apps/iOS/Assets.xcassets "$out/"
(
  cd "$out" || exit 1
  openssl req -x509 -newkey rsa:2048 -noenc -days 30 -keyout private.pem -out studio.pem -subj /CN=CraftStudio
  openssl x509 -in studio.pem -outform DER -out Studio.cer
  tailscale ip -4 | tr -d '\n' > Studio.txt
  xcodegen generate
  xcodebuild -project CraftPreview.xcodeproj -scheme CraftPreview -configuration Debug -destination 'generic/platform=iOS' -derivedDataPath Derived build
)
xcrun devicectl device install app --device "$phone_id" "$out/Derived/Build/Products/Debug-iphoneos/CraftPreview.app"
python3 apple/CraftPreview/studio.py "$out" "$phone_name"
```

Set `phone_id` to the paired iPhone from `xcrun devicectl list devices` and `phone_name` to its short Tailscale name. The Studio listens only on its tailnet IPv4 address. The relay accepts the one selected phone on ports 33524 and 37321, with fixed destinations at loopback 3524 and 57321. It stops when the preview server exits. The phone binds only loopback, verifies the bundled Studio certificate, and loads the app at `http://127.0.0.1:3524/sign-in`. It has no HealthKit or location entitlement. Stopping the relay disconnects the phone. To rotate the pinned certificate or change the Studio address, rebuild and reinstall from a fresh folder.
