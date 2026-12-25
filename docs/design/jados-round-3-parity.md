# JADOS Round 3 parity

Baseline is the upgrade branch at 316752b and the approved Round 3 folder from 2026-12-12. The comparison and component boards are design tools. Only the surfaces inside their phones belong in the product. Use actual account data in place of every example.

| Surface | At intake | Difference to check |
| --- | --- | --- |
| Compare, Wildtype, Alloy, Voltage, shared kit | Missing in product | Three looks with Wildtype first. The app has a separate White and Black ground setting. |
| First run, splash and guide, goal and frequency, restrictions and review, picks, Health, privacy and tribe, final arithmetic | Present in part | Two live flows collect the profile and run rule checks. The prototype skips required profile fields and uses mock Health permissions. |
| Logos, nine launch and tap variants | Missing in product | Existing web and iOS marks predate the kit. |
| Meet Dash and chat companion picker | Missing in product | The old disabled Today care feature uses a separate collection. Keep it separate. |
| Coach, voice, island, idle, listening, looking, thinking, researching, acting, done, unsure, error | Present in part | Chat, mic, uploads, approval and undo exist. Add the state art and labels. |
| Community, following, discover, composer, profile, messages, stories | Present in part | Real feed and actions exist. Local stories and messaging examples do not imply a messaging service. |
| Today, day range, calorie pass, score, next meal, macro ring, log | Present in part | Keep the server revision and logged meals authoritative. The sample score is not a product signal. |
| Recipe, saved collection, source, label, scan | Present in part | Private recipe and scan flows exist. The example price and creator metadata are fictional. |
| Ask Dash, swaps, workout plan, basket, research, dinner, source, confirmation and undo | Present in part | The product has scoped chat, meal swaps, shopping, workout logs and undo. The scripted routine builder, cost ranking and source links need live equivalents. |
| Live widgets, timer, run, pulse, water, friends, sunset, audio and score privacy | Missing in product | In-app Health data and Watch support do not implement the lock screen. |
| Body, Health connections, Liquid Dynamic Nutrition, exercise, sleep | Missing in design | Preserve real device and manual controls. |
| Foods, weekly plan, shopping, quick log, settings, account and privacy, sign-in | Missing in design | Keep all existing product actions accessible. |
| Developer galleries | Missing in design | Development-only surfaces do not ship. |

## Companion delivery

- (Changed on 2026-12-25: the picker is no longer a dialog. The final step of setup and Settings › Your agent show the face large, and each tap is saved at once.) In Settings or the final step of either first-run flow, choose Chat companion. Pick a body and a look, use the arrows for expressions, or tap the large face for the full preview. Confirm to refresh the dock, coach header and welcome art. Closing the picker without confirming discards the preview.
- Dash and Wildtype are the defaults. The choice belongs to the signed-in account on this device, like the ground setting. No server migration or new profile field is required. A saved White or Black ground still wins. Every account without a saved ground starts dark, including accounts that previously used the implicit light default.
- The Round 3 eyes, orbit, status vocabulary and color cues also work on all eleven original bodies. The coach uses actual messages, attachments, actions and failures. The transcript owns the thinking label. Done only appears during the send confirmation, never when opening a saved reply. Dictation and conversation search supply listening and research feedback. The picker examples are local previews and cannot send chat, record audio, log meals or apply changes.
- Pounce, Press and Breakaway use the supplied marks. Pounce is the static iOS launch image and app icon. The web uses animated SVG marks. The iOS web shell uses the same picker as the web app. There is no separate native preference.
- Checked the picker and detail in Wildtype and Alloy at 390 and 1440 web widths and in an iPhone 17e simulator. The simulator used a separate bundle ID and an offline component fixture in the web shell. The native app also compiled against its normal configuration. Screenshots show a sample choice and isolated components, without a signed-in production session. The original board shows Wildtype only. The preview uses the device status bar and a return button in place of the demo link. The desktop picker is phone-sized.
- The component test covers every combination of 12 bodies, 9 expressions and 3 looks. The native package tests and web build do not establish live HealthKit sync, signed-in chat, or physical-device behavior.

## Round 3 implementation and remaining differences

Wildtype is the default. Alloy and Voltage have their own palettes, marks and fonts. The same React UI runs on web and in the iOS web view. The source for the shared CSS, local vector assets and examples is the approved Round 3 kit. The app scopes the kit selectors and animations so they can coexist with the existing sheets, forms and navigation.

| Surface | In the draft | Difference from the board |
| --- | --- | --- |
| Compare, look boards, components | Product screens use the kit. The appearance picker switches looks. | The comparison and component catalogs are design references. The product does not ship the review workspace. |
| First run and sign-in | Runner splash, guide, training frequency and days, device step and companion selection. | Both real flows still collect profile, consent and safety inputs. The exact sample sequence is in the practice guide. An iPhone requests Health access through the native bridge. |
| Identity and Dash | Three launch marks, eleven new bodies and Dash, nine expressions, logo studies and tap reactions. | iOS uses static launch artwork. The other motion studies are interactive examples. The status bar belongs to the device. |
| Today | Pass, log, scan when enabled, cook, share, score, next meal, macro chart, day, week, month and logged meals. | The server owns targets. A missing score stays blank. The calendar and detailed controls expand below. A trailing week or 30-day view counts logged dates and indicates partial data. |
| Community | Following rail, invitation, feed with video controls, Discover with price limits, posting, messages, profile and save actions. | The rail links to existing posts. No separate ephemeral story service. Actual media, consent and available conversations determine the content. |
| Coach and Ask Dash | Opening orb, protein chart, five editable prompts, source review and removal, optional handoff to chat. | Live replies use the existing coach, approvals and tools. A prompt does not guarantee a research result, a verified price or a successful action. The exact five canned interactions are examples. |
| Recipes, shopping and training | Recipe artwork and foil label. Review the basket and amounts before adding selected lines. The four-week schedule in Body or Ask Dash supports save and undo on this device. | The product keeps source rights, swaps, eligibility, real serving numbers and cooking controls. A schedule never records a completed workout or changes the server target. |
| Widgets and Lock Screen | In-app widgets, hidden-by-default readings and an opt-in native cooking timer with a Live Activity and Dynamic Island view. | Only the timer leaves the app. No live friend location, audio playback, or continuous pulse stream is available to mirror. The phone may decline Live Activities. |
| Other screens | The shared style roles cover existing forms, sheets, cards, food, privacy, quick log and account controls. Body keeps Apple Health and Liquid Dynamic Nutrition. | These screens have no equivalent Round 3 full-screen design. Existing actions and layout hierarchy remain, including the native device tools. The development galleries remain development-only. |

From Settings, **Try Ask Dash** opens the practice area. The four guides contain local sample data. The guide controls do not change live records, start Health access or call the coach.

## Phone build 3 and the shared product screens

- Both clients use the same meal cards. The cover shows the actual ingredients and portion figures. Opening a meal folds the photograph into a thumbnail. Log, Swap and Details retain their existing handlers. An unknown dish uses the selected JADOS mark.
- The meal plan links to Shopping where available. A single field accepts new items or finds existing items for checkoff. A shortcut skips rows with rule marks, recalls or week-specific controls. The cart ring counts the same pending and saved checks as the list.
- Ask is part of the dock. A contextual Ask label opens the source sheet. The companion still appears in the conversation and during live input. Replies render inline with the original structured meal, progress, note, approval and action components.
- Settings has five rows that open in place: Body & targets, Meals, Food & water, Connections and Account. The shared page and card headings, tabs, fields, health readings and Week controls use the selected look. An explicit White background choice remains available.
- iOS adds a native launch transition, safe-area layout, title-driven pull to dismiss, a sliding range selection, and like feedback. The phone bridge accepts feedback only on the main frame at the configured origin. Reduced motion disables animated feedback. Build 4 preserves touch feedback and requests a toolbar-free Vercel preview on iPhone. The platform still controls permissions, sign-in and the system status bar.
- Motion studies from 60fps informed the [sheet](https://60fps.design/shots/apple-music-player-controls-collapse-interaction), [chart](https://60fps.design/shots/harvee-tab-switch-graph-morph-interaction) and [like](https://60fps.design/shots/threads-likes-count-up-animation) transitions. No footage is bundled.

Build 3 checks covered the meal stack, cart, conversation, Body and Today in Wildtype and Alloy in isolated fixtures. Browser widths were 320, 390 and 1440. The iPhone 17e simulator used a separate QA app with sample data. These are component checks, so the surrounding screens, sample values and navigation in the fixtures can differ from a signed-in account. The web suite ran 7,009 targeted tests with 109 skipped. Lint, TypeScript, the production build, client size limits and simulator and device compilation passed. Installation on the paired iPhone was verified separately. Physical gestures, frame rate, private data, live sync and all signed-in workflows remain unverified.

## Verification boundary

The local review compares 14 views in Wildtype and Alloy at 390 and 1440 browser widths against the reference boards and an iPhone 17e simulator at phone width. These include two companion views, six main screens, welcome, the prompt sheet and four practice pages. The web captures use isolated production components with sample data and navigation adapters. The simulator uses the shared iOS web shell with a test bundle ID and an offline fixture in place of normal bootstrap. The recipe image isolates the hero and nutrition label. These captures omit app-wide navigation and do not verify the complete signed-in routes. The production iPhone target was built separately with signing disabled.

Local checks passed for lint and docs, TypeScript, the production web build and the client bundle budget. The larger targeted web run passed 1,717 tests with 35 skipped. The focused design, timer and Round 3 rerun passed 195 tests. The Swift package passed 89 tests and the iOS simulator build succeeded. The native timer request still needs a signed-device check, as do live Health access, production sign-in and remote coach responses. No production data, migration or deployment was used for this pass.

## Original companion art

Higgsfield generated eleven transparent 1024 px bodies from text descriptions. Each became a 384 px WebP under `public/dash/`. The app draws the facial expressions separately. No reference screenshot or other artist’s drawing ships. Dash, the SVG eyes, the logo variants and the orbit use the approved design files and required no generation credits.

| Asset | Companion body | Higgsfield job | Credits |
| --- | --- | --- | ---: |
| ice.webp | Clear ice drop | 1637a7dc-c302-44d1-90e0-5a2a36e9e9a6 | 1.25 |
| ghost.webp | Blue ghost | aa5ccb5e-fa60-4c0f-ae41-100b8a2c4655 | 1.25 |
| pea.webp | Pea with a green shoot | fcbeddbe-554e-4906-93f6-857b44431d82 | 1.25 |
| orange.webp | Citrus with a leaf | d7557270-2377-4595-93eb-7c7d03a45f8c | 1.25 |
| mince.webp | Ground beef cube | c82eabcb-233b-4742-b4e3-3961418cb07b | 1.25 |
| burger.webp | Burger with a fry | dcd63ca1-fbc7-437f-a7fc-a7592d7e8080 | 1.25 |
| radish.webp | Root with radish greens | aab6532d-8d69-444b-8d0f-d8556bc39df1 | 1.25 |
| fennel.webp | Fennel bulb | 96587c0e-e540-417b-ab33-af7b69e8de11 | 1.25 |
| croissant.webp | Croissant chef | dfcfb579-4369-48eb-aa17-c0aa48ff0d40 | 1.25 |
| steak.webp | Steak chef | 5fe3d486-9d0f-47d4-bd86-0ede4499126e | 1.25 |
| asparagus.webp | Asparagus with a bandana | c67e740e-b6f8-477d-b1bf-e3a6d5d2f8de | 1.25 |

Balance before and after generation was 459.90 and 446.15 credits. Estimated and actual total was 13.75 credits for 11 of 20 approved assets. No other paid service was used.
