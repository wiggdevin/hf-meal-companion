# JADOS for Apple platforms

A native SwiftUI client for JADOS (Just A Dash Of Sugar). It has three apps:

- **Mac:** a window, a menu bar quick log, and an agent CLI and MCP server.
- **iPhone:** five tabs plus HealthKit background sync.
- **Apple Watch:** water logging and today's workouts.

It follows the BAMA layout (`daveebbelaar/bama`): one Swift package, no Xcode GUI needed for the
Mac app, and build products outside the repo.

The server owns every number. The app shows the server's last answer, keeps a copy for offline
use, and queues changes made offline. It never derives or invents targets:

- With no target revision, the app shows "needs profile".
- No calorie change moves protein.
- There is no default server, account or person.

## Layout

| Target | What it holds |
|---|---|
| `MealCore` | Models, dates, the HealthKit ingest contract (mirrors `lib/health/contract.ts`), the Liquid Dynamic preview, design tokens, the agent protocol |
| `MealAPI` | HTTP transport, endpoints, the MCP client, the AG-UI coach stream, the Keychain secret store |
| `MealPersistence` | The per-account local cache and offline queue |
| `HealthKitBridge` | The HealthKit provider (live on iPhone and Watch, unavailable on Mac), anchored change sets, the sync coordinator |
| `HarvestUI` | The shared model (`CompanionModel`) and the JADOS SwiftUI screens (Today, Social Feed, Onboarding, Shopping, Activity, Coach, Settings) |
| `MealCompanionApp` | The Mac app; the same binary is the CLI and the MCP server |
| `Apps/iOS`, `Apps/watchOS` | The iPhone and Watch app shells and their entitlements (built from `project.yml`) |

The design values are JADOS tokens from the repo's `app/design-tokens.css`. The file and type names
still say Harvest. The display/body fonts (Inter, Archivo, Instrument Serif) are not bundled, so the app uses
the system font until they are.

## Build

```sh
cd apple/MealCompanion
swift build --scratch-path ~/Library/Developer/MealCompanion/build
swift test  --scratch-path ~/Library/Developer/MealCompanion/test-build
./build.sh            # release build, installs ~/Applications/Meal Companion.app and links ~/.local/bin/meal-companion
./build.sh --debug --open
```

To build the iPhone, Watch and Xcode Mac targets, use XcodeGen. Generate the project next to the
spec: XcodeGen writes the local package path relative to the project. `MealCompanion.xcodeproj` is
gitignored.

```sh
xcodegen generate --spec apple/MealCompanion/project.yml
xcodebuild -project apple/MealCompanion/MealCompanion.xcodeproj -scheme MealCompanionIOS \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath ~/Library/Developer/MealCompanion/xcode-dd build
```

| Target | Bundle id |
|---|---|
| Mac | `app.mealcompanion.mac` |
| iPhone | `app.mealcompanion.ios` |
| Watch | `app.mealcompanion.ios.watchkitapp` |

The iPhone app has HealthKit and HealthKit background delivery. The Watch app has HealthKit. To run
on a device, set your own team and bundle ids.

## Sign-in

In Settings, enter the server URL and your account id. Then save the secrets you need. Each one is
stored in the Keychain, per account, and never shown again.

- **Session:** the `Cookie` header value of a signed-in web session. The server reads sessions from
  the Supabase cookie and has no bearer path for the app yet.
- **Health ingest token:** a `health_sources` token for `POST /api/health/ingest`.
- **MCP token:** a bearer token for `/api/mcp`. Asking the coach with it (`/api/ag-ui`) needs `read` and `log:write`.

## Agent CLI and MCP

The Mac binary is also a command line tool. It talks to the running app over a Unix socket
(`~/Library/Application Support/MealCompanion/agent.sock`, mode 0600). It starts the app if needed,
unless you pass `--no-launch`.

```sh
meal-companion help
meal-companion today --json
meal-companion water log 250
meal-companion queue clear --yes      # destructive commands need --yes
meal-companion help --json            # every command as a schema
```

Exit codes: 0 ok, 1 error, 2 usage, 3 not found, 4 app not running.

To register the MCP server with Claude Code:

```sh
claude mcp add meal-companion -- ~/.local/bin/meal-companion mcp
```

For tests, use `APP_STORE=<throwaway folder>`. It moves the store and the socket there and uses an
in-memory secret store. `APP_STORE=/tmp/mc-test meal-companion --selftest` runs the built-in checks.
Keep the path short: a Unix socket path must be under 104 bytes. With a longer path the app does
not listen (it logs why) and every command reports "app not running".

## Server endpoints

These are used and exist on `main`:

- `/api/targets`
- `/api/health/ingest` (v1 envelope)
- `/api/shopping/periods`, plus its lines
- `/api/mcp`, with `get_targets`

These are called but **not on `main` when this was written**:

- `/api/nutrition/dynamic`
- `/api/health/workouts`
- `/api/health/sleep`
- `/api/ag-ui`
- the v2 ingest payload
- the MCP tools `get_today`, `log_water` and `get_dynamic_nutrition`

The app treats a 404 from one of these as "not deployed" and keeps the change queued.

## Known limits

- The session must be a pasted cookie header (see Sign-in).
- A deleted sleep segment does not recompute its night on the server.
- A queued change that waits on a not-deployed endpoint can hold back later changes in the queue.
- The on-device Liquid Dynamic preview always shows "held", because eligibility is only known on the server.
- The Mac app is not sandboxed (direct distribution, as in BAMA), so the agent socket works.
