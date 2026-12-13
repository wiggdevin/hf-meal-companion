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

- In Settings or the final step of either first-run flow, choose Chat companion. Pick a body and a look, use the arrows for expressions, or tap the large face for the full preview. Confirm to refresh the dock, coach header and welcome art. Closing the picker without confirming discards the preview.
- Dash and Wildtype are the defaults. The choice belongs to the signed-in account on this device, like the ground setting. No server migration or new profile field is required. A saved White or Black ground still wins. Every account without a saved ground starts dark, including accounts that previously used the implicit light default.
- The Round 3 eyes, orbit, status vocabulary and color cues also work on all eleven original bodies. The coach uses actual messages, attachments, actions and failures. The transcript owns the thinking label. Done only appears during the send confirmation, never when opening a saved reply. Dictation and conversation search supply listening and research feedback. The picker examples are local previews and cannot send chat, record audio, log meals or apply changes.
- Pounce, Press and Breakaway use the supplied marks. Pounce is the static iOS launch image and app icon. The web uses animated SVG marks. The iOS web shell uses the same picker as the web app. There is no separate native preference.
- Checked the picker and detail in Wildtype and Alloy at 390 and 1440 web widths and in an iPhone 17e simulator. The simulator used a separate bundle ID and an offline component fixture in the web shell. The native app also compiled against its normal configuration. Screenshots show a sample choice and isolated components, without a signed-in production session. The original board shows Wildtype only. The preview uses the device status bar and a return button in place of the demo link. The desktop picker is phone-sized.
- The component test covers every combination of 12 bodies, 9 expressions and 3 looks. The native package tests and web build do not establish live HealthKit sync, signed-in chat, or physical-device behavior.

## Remaining differences from the intake list

The picker and expression preview are new product surfaces. The global type and accent roles, native launch and app icon are updated. The following parts still differ from the boards.

| Surface | Remaining difference and reason |
| --- | --- |
| Shared kit and existing product screens | The internal layout of Today, recipes, community, Health, settings, coach, food, shopping and log screens still uses existing components. Shared tokens alone do not reproduce the Round 3 layouts. |
| First run | The picker is present in both completion flows. The earlier steps retain real profile, consent and eligibility checks. The scripted tour is not connected. |
| Animated identity | The web launch artwork covers three selected marks. The complete logo gallery, tap reactions and other six studies remain on the reference board. |
| Ask Dash | Five scripted examples, post context, routine planning, source-backed research and price sorting still need product actions tied to real records. No demo success is treated as an applied change. |
| Platform surfaces | Live Activities, island interactions, remaining native device tools and lock-screen controls are outside the shared web component. They require native implementation. |
| Verification | Only companion views have side-by-sides. The remaining screens need comparison once implemented. |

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
