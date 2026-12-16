# Craft Routes

A small internal iPhone app (iOS 18+) that gets a run or ride route into a JSON file. It records
with the phone's GPS, or reads a workout you choose from Apple Health. It is separate from
`apple/MealCompanion`: no shared target, no server, no account, no network code.

| Path | What it holds |
|---|---|
| `Sources/RouteCore` | The file format and its checks, route cleaning, the recorder's rules and private storage. No CoreLocation, HealthKit or SwiftUI. |
| `App` | The screens, `CLLocationManager` (`PhoneLocation.swift`) and Apple Health (`HealthRoutes.swift`) |
| `Tests` | Swift tests for `RouteCore`. They need no permission and no device. |

## Build and test

Work in a copy, so no generated file lands in the repo.

```sh
COPY=$(mktemp -d)/CraftRoutes
cp -R apple/CraftRoutes "$COPY" && cd "$COPY"
swift test
xcodegen generate
xcodebuild -project CraftRoutes.xcodeproj -scheme CraftRoutes \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath ./DerivedData CODE_SIGNING_ALLOWED=NO build
```

A full phone build needs signing for `com.zerosum.mealcompanion.craftroutes` with the HealthKit capability.
For GPS checks on a team with only a wildcard development profile, use the recorder-only build
from a fresh copy. It uses a separate bundle ID and omits the
Health screens, permission text and entitlement. The Apple Health checks still need the full build.

```sh
/usr/libexec/PlistBuddy -c 'Delete :NSHealthShareUsageDescription' App/Info.plist
sed '/HealthKit.framework/d; /CODE_SIGN_ENTITLEMENTS:/d' project.yml > recorder.yml
xcodegen generate --spec recorder.yml
xcodebuild -project CraftRoutes.xcodeproj -scheme CraftRoutes -configuration Debug \
  -destination 'generic/platform=iOS' -derivedDataPath ./DerivedData \
  PRODUCT_BUNDLE_IDENTIFIER=com.zerosum.mealcompanion.craftrecorder \
  SWIFT_ACTIVE_COMPILATION_CONDITIONS='$(inherited) CRAFT_RECORDER_ONLY' \
  EXCLUDED_SOURCE_FILE_NAMES='HealthRoutes.swift HealthSection.swift' build
```

## The file

```
{ version: 1, source: 'healthkit' | 'recorder', id: UUID, sport: 'run' | 'ride',
  start: ISO8601, end: ISO8601, tz: IANA, segments: [[{ lat, lon, at: ISO8601 }]] }
```

- `id` is the `HKWorkout` UUID or the recording's UUID, in upper case like the app's
  `vendor_workout_id`. Exporting again gives the same id. Compare ids without case.
- Times are UTC with three decimals. Each point is strictly later than the one before it, across
  segments, and inside `start` and `end`.
- At least 2 points per segment, at most 10,000 points, 128 segments and 24 hours.
- A longer route keeps the ends of every segment, loses points evenly between them, and the screen
  says how many. A route that breaks another limit is not exported, and the screen says why.

## Rules

- **Recording.** Location starts only on Start or Resume, and stops on Pause, End, Discard, an error
  or at 24 hours. Pause and Resume make separate segments. A fix is refused when it is from before
  the segment, over 15 s old on arrival, not later than the last one, or vaguer than 50 m.
- **Errors.** Lost permission, lost precise location or a location failure ends the recording and
  keeps its points. "No position yet" (a tunnel) is not an error.
- **Storage.** Each point is written as it arrives to a file that is encrypted while the phone is
  locked and left out of backups. After a crash the recording is listed as interrupted.
- **Apple Health.** Read only, when you tap. Nothing from it is stored. Points inside a pause are
  left out. A workout with no time zone uses UTC, and the screen says so.
- **Privacy.** No logs, uploads or map (map tiles would send the place to a server). A file leaves
  only through the Files sheet, after a warning. Only import a real route into your own private account.
- **Same id, different file.** A workout with no saved time zone, exported again after the phone
  changed zone, or after more of its route synced from the watch, gives a different file with the
  same id. The importer in Train refuses that.
- **Synthetic route.** Two fixed routes in open ocean near 0°, 0°. Their ids start with `5EED0000`
  and the file names with `SYNTHETIC`. `source` is `recorder`, because the format has no other value.

## Check on a real iPhone

Nothing here has been proved on a device yet. Delete the recordings and files when you finish.

1. Tap Start run and choose Don't Allow. Expect an explanation, a Settings button and no recording.
2. Allow While Using but turn Precise Location off. Expect a request for precise location. Refuse
   it and expect an explanation.
3. Allow both. Start, lock the screen and walk for five minutes. Expect the point count to have
   grown, and iOS's location indicator while another app is open. Write down what the locked screen
   itself shows: the app has no Live Activity, so it may show little.
4. Pause, lock and walk to another place. Expect no indicator. Resume there, walk and end. Expect
   two parts, no points from the pause and no distance for the gap.
5. While recording, set Location to Never in Settings. Expect the recording to be saved. iOS may
   close the app; then it is listed as interrupted.
6. Record, then swipe the app away. Open it and expect the points, marked interrupted.
7. Discard a recording and reopen the app. Expect it to be gone.
8. Choose from Apple Health. Try an outdoor run with a pause, an outdoor ride, an indoor run (no
   route) and a workout over three hours (many batches, points left out evenly).
9. Refuse Workout Routes in the Health app and read again. Expect "no route", not a crash.
10. Export the same workout twice to On My iPhone, open both files and compare them. Expect two
    complete, identical files.
