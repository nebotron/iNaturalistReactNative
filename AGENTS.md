# AGENTS.md

This file provides guidance for AI coding agents working with code in this repository.

## Project Overview

iNaturalistReactNative is the official iNaturalist mobile client written in React Native, replacing the legacy iOS and Android native apps. It's a community science platform where users photograph organisms, upload observations, and get AI-powered species identifications.

## Development Commands

### Running the App
```bash
# Start Metro bundler (with cache reset recommended to avoid build issues)
npm start -- --reset-cache

# Run on iOS
npm run ios

# Run on Android
npm run android

# Run release builds
npm run ios:release
npm run android:release
```

### Testing
```bash
# Run all tests (integration + unit)
npm test

# Run only unit tests
npm run test:unit

# Run only integration tests
npm run test:integration

# Run individual test by name
npx jest

# E2E tests (requires Detox setup)
npm run e2e              # Build and test both iOS + Android (use e2e:ios for iOS-only)
npm run e2e:android      # Build and test Android
npm run e2e:test         # Run tests without rebuilding
```

### Linting
```bash
# Run all linters (eslint, rubocop)
npm run lint

# Auto-fix linting issues
npm run lint:fix

# Run individual linters
npm run lint:eslint
npm run lint:rubocop    # Ruby linting (fastlane)
npm run lint:tsc        # TypeScript checking
```

**Note on `lint:tsc`:** The repo has a large pre-existing TypeScript error baseline (roughly 970 errors as of November 2026), so a clean run is not expected. The standard is to add no new errors in files you touch — verify by filtering the tsc output for your filenames and comparing against the pre-change state. TS7016 implicit-`any` errors from importing untyped `.js` modules are part of the accepted baseline; do not add `@ts-ignore` comments for them.

**Never silence a type error you can't honestly fix.** Casts (`as unknown as X`), non-null `!`, and widening a type to `object`/`Function` quiet `tsc` while leaving the mismatch in shipped code. If an error is a legitimate mismatch that can't be resolved within the scope of your change, leave it reported

### Translations
```bash
# Build translation JSON from Fluent files
npm run translate

# Prepare fastlane metadata for app stores
npm run prepare-fastlane-metadata
```

### Icons & Assets
```bash
# Rebuild icon font from SVG files in src/images/icons/
npm run icons

# Add example AI model files
npm run add-example-model
```

### Cleanup
```bash
# Clean project (interactive menu for caches, builds, pods, node_modules)
npx react-native clean-project

# Full clean and restart
npm run clean-start
```

## Code Architecture

### Navigation Structure

The app uses React Navigation 7 with `@react-navigation/native-stack` and `@react-navigation/bottom-tabs` in a nested hierarchy:

1. **RootStackNavigator** (NativeStack, top level) - `src/navigation/RootStackNavigator.tsx`
   - **OnboardingStackNavigator** - Registered first (so it's the initial route) only when `!onboardingShown`, or, with onboarding v2 on, for a signed-out install that hasn't finished v2 (`onboardingV2Shown`), so existing signed-out users see its terms step once. Flags usually load after launch, so in that case it's pushed over whatever is open when the flag arrives; closing the carousel resets the root to TabNavigator with Login on top
   - **BottomTabNavigator** - Always registered, because the carousel's exit reset targets `TabNavigator` before `onboardingShown` flips (React Navigation drops a reset naming an unregistered route). As a result, any root-level reset to `TabNavigator` during onboarding removes the carousel without setting `onboardingShown` — including `/observations/{id}` deep links via `navigateToObsDetails`, which are intentionally left unguarded. Contains four tabs:
     - `MenuTab` → TabStackNavigator (initialRouteName: "Menu")
     - `ExploreTab` → TabStackNavigator (initialRouteName: "RootExplore")
     - `ObservationsTab` → TabStackNavigator (initialRouteName: "ObsList")
     - `NotificationsTab` → TabStackNavigator (initialRouteName: "Notifications")
   - **NoBottomTabStackNavigator** - Camera, PhotoLibrary, GroupPhotos, SoundRecorder, plus SharedStackScreens
   - **LoginStackNavigator** - Login, SignUp, ForgotPassword, etc.
   - **OnboardingReplayStackNavigator** - The onboarding education steps replayed from Settings

Key design patterns:
- All four bottom tabs share the **same `TabStackNavigator` component** (`src/navigation/StackNavigators/TabStackNavigator.tsx`) with different `initialRouteName` values, giving every tab access to the full screen catalog.
- **`SharedStackScreens`** (`src/navigation/StackNavigators/SharedStackScreens.tsx`) is a `Stack.Group` rendered in both `TabStackNavigator` and `NoBottomTabStackNavigator`, so screens like ObsEdit, TaxonDetails, Match, and Suggestions work from either context.
- The `NavigationContainer` lives in `src/navigation/OfflineNavigationGuard.tsx` with a global `navigationRef` from `src/navigation/navigationUtils.ts`.
- Deep linking is handled manually via React Native's `Linking` API in `src/components/hooks/useLinking.ts` (no React Navigation `linking` config).

To add a new screen, place it in the appropriate navigator: `TabStackNavigator` if it needs bottom tabs visible, `NoBottomTabStackNavigator` if not, or `SharedStackScreens` if it needs to be reachable from both contexts.

**Details:** the full navigator hierarchy, screen-param typing, and deep-linking are in `agent-docs/architecture/navigation-patterns.md`.

### State Management

The app uses a hybrid state management approach:

- **Zustand stores** (`src/stores/`) - Global app state slices. Key examples include:
  - `createObservationFlowSlice` - Observation creation/editing flow
  - `createUploadObservationsSlice` - Upload queue and status
  - `createSyncObservationsSlice` - Syncing observations from server
  - `createLayoutSlice` - UI preferences and flags (default vs advanced mode, obs-detail tab, screen-after-photo, shown-once flags)
  - `createExploreSearchesSlice` / `createExploreAdvancedSearchSlice` - Explore recent and saved searches, advanced-search mode
  - `createMyObservationsSlice` - My Observations sort, search, per-view state, and scroll position
  - `createFeatureFlagSlice` - Feature flag state
  - See `src/stores/` for the complete list of slices.

- **React Query** - Server state management and API caching (uses `@tanstack/react-query`)

- **React Context** - Feature-specific state:
  - `ExploreContext` - Explore search state (subject, location, filters, sort)
  - `RealmContext` - Realm database access
  - Note that a context mounted inside a bottom-tab screen does **not** survive tab switches or a trip to the camera — the tab tree is unmounted and reset out from under it. State that needs to last a session belongs in a Zustand slice; see the "Screen state that has to live in Zustand" section of the doc linked below.

**Details:** store architecture, MMKV persistence, and the Realm/Zustand division of responsibilities are in `agent-docs/architecture/realm-and-zustand.md`.

### Data Persistence

- **Realm Database** (`src/realmModels/`) - Primary local data store
  - Key models include `Observation`, `Photo`, `ObservationPhoto`, `Sound`, `ObservationSound`, `Taxon`, `TaxonPhoto`, `User`, `Identification`, `Comment`, `Vote`, `Flag`, `Application`, and `QueueItem` (see `src/realmModels/` for the full set)
  - Bump `schemaVersion` in `realmModels/index.ts` whenever the schema changes, and add a migration — see that file for the current version
  - Migration logic for schema updates is in `realmModels/index.ts`
  - All observations are stored locally first, then uploaded asynchronously

- **MMKV** - Fast key-value storage via `zustandStorage` for Zustand persistence

**Details:** working with Realm objects in the React layer (live-object gotchas, the missing Realm→API converter, `mapTo` field-name debt) is documented in `agent-docs/architecture/realm-and-zustand.md`. Photo and sound storage paths, lifecycle, and cleanup are in `agent-docs/architecture/media-filesystem-lifecycle.md`.

### API Layer

API calls are organized in `src/api/`:
- Uses `inaturalistjs` library as the primary API client
- Wrapper functions in `src/api/*.ts` handle error logging and data transformation (most return types are still inferred as `any` from the untyped `inaturalistjs` client)
- API responses are transformed to match local Realm schema
- Base API URL configured via `.env` file (`API_URL`)

**Details:** the wrapper-only rule and the `useAuthenticatedQuery`/`useAuthenticatedMutation` base hooks are covered in `agent-docs/architecture/api-layer.md`.

### Upload System

The upload system (`src/uploaders/`) handles offline-first observation uploads:
- `observationUploader.ts` - Uploads observation data to API
- `mediaUploader.ts` - Uploads photos/sounds to the iNaturalist API (`inatjs.photos.create`/`sounds.create`), then associates them with observations
- Upload queue is held in Zustand (`createUploadObservationsSlice.uploadQueue`), not in Realm. (The Realm `QueueItem` model is a separate settings-sync work queue used by `useWorkQueue` for `locale-change`/`taxon-names-change`.)
- Zustand slice `createUploadObservationsSlice` manages upload state and progress
- Uploads use keep-awake, and continue in the background: on iOS through location updates while location history is on, with the app's own Live Activity, else on iOS 26+ in a continued-processing task (`sharedHelpers/continuedTask.ts`). Older iOS versions without location history allow about 30 seconds, then uploads resume when the app is next opened

**Details:** the four-step pipeline, error-recovery table, and timeout/keep-awake rules are in `agent-docs/architecture/upload-system.md`.

### AI Camera & Computer Vision

The AI Camera uses on-device computer vision models:
- Vision Camera plugin: `vision-camera-plugin-inatvision`
- Model files: `.tflite` (Android) and `.mlmodel` (iOS) for species prediction
- Taxonomy file: `taxonomy.csv` (same file on Android and iOS)
- Geomodel files for location-based filtering
- Model file paths configured in `.env` via `ANDROID_MODEL_FILE_NAME`, `IOS_MODEL_FILE_NAME`, etc.
- Models not in repo - downloaded via `npm run add-example-model` or from releases in `inaturalist/model-files` repo

**ONNX Runtime** (Audio ID, its geomodel and the subject detector) is the app's own build, in `ios/vendor/onnxruntime/`, holding only the operations those three models use. A model that needs another operation won't open. When you change a `.onnx` file, check that the `ONNX Runtime (iOS)` workflow passes; `ios/vendor/onnxruntime/README.md` says how to rebuild the library if it doesn't.

### Internationalization (i18n)

Translation system using Fluent and i18next:
- Source strings: `src/i18n/strings.ftl` (US English only)
- Translations: `src/i18n/l10n/` (pulled from Crowdin, do not edit directly)
- Use `useTranslation()` hook in components: `const { t } = useTranslation();`
- For complex interpolation with components, use `<Trans>` component
- Run `npm run translate` after modifying `strings.ftl` to validate and build JSON
- Fluent syntax: https://projectfluent.org/fluent/guide/

**Key translation guidelines:**
- Labels should match content (max 100 chars)
- Change label when content changes (don't reuse keys for different meanings)
- Add comments for context unless self-explanatory
- Use double-dashes for disambiguation (e.g., `Unknown--rank`, `Unknown--taxon`)
- Avoid variables when possible - create separate strings for each case
- Pluralize with selectors: `{ $count } { $count -> [one] observation *[other] observations }`

**Details:** `agent-docs/conventions/i18n-conventions.md`.

### Styling

- **Nativewind** (Tailwind CSS for React Native) - Primary styling system
- Uses Tailwind utility classes via `className` prop
- Custom Tailwind config: `tailwind.config.js`
- Some legacy components use StyleSheet.create()
- **React Native Paper** - Material Design components for some UI elements

**Details:** component structure, styling, and accessibility conventions are in `agent-docs/conventions/component-conventions.md`. For NativeWind 4-specific gotchas (className resolution, class-conflict order, third-party component registration), see `agent-docs/conventions/nativewind-v4.md`.

### Module Aliases

Babel module resolver provides import aliases (defined in `babel.config.js`):
```javascript
import Component from "components/MyComponent";  // instead of ../../../components/MyComponent
import { useObservation } from "sharedHooks";
import { formatDate } from "sharedHelpers";
import { Observation } from "realmModels";
```

Available aliases: `api`, `appConstants`, `components`, `dictionaries`, `i18n`, `images`, `navigation`, `providers`, `realmModels`, `sharedHelpers`, `sharedHooks`, `stores`, `styles`, `tests`, `uploaders`

**Details:** full alias table with example imports in `agent-docs/conventions/import-aliases.md`.

### Key Directories

- `src/components/` - React components organized by feature (Camera, Explore, MyObservations, etc.)
- `src/sharedHooks/` - Reusable React hooks across features
- `src/sharedHelpers/` - Pure utility functions
- `src/navigation/` - React Navigation configuration and navigators
- `src/realmModels/` - Realm database schemas and model logic
- `src/api/` - API wrapper functions
- `src/uploaders/` - Upload queue and processing logic
- `tests/unit/` - Unit tests for individual modules
- `tests/integration/` - Integration tests with mocked APIs and Realm
- `e2e/` - End-to-end Detox tests

## Testing Guidelines

- Jest + React Native Testing Library for unit/integration tests; `factoria` + `@faker-js/faker` for mock data (`Local*` = locally persisted, `Remote*` = API/external)
- Initialize i18next in test files: `beforeAll( async () => { await initI18next(); } );`
- Test user behavior, not implementation details
- Assert on queried elements with RNTL matchers (`toBeVisible`, `toBeDisabled`), not `toBeTruthy` — `getBy*` already throws when the element is absent. Plain values in helper/hook tests are unaffected.
- E2E tests require real iNaturalist credentials in `.env` (`E2E_TEST_USERNAME`, `E2E_TEST_PASSWORD`)
- **Native (Objective-C) code has no coverage from Jest**: every Jest test mocks `NativeModules`, so a crash in `ios/iNaturalistReactNative/*.m` passes every JS test. Native unit tests live in `ios/tests/*Test.m` and run with `ios/tests/run.sh` on a Mac (Clang static analyzer, then the test under AddressSanitizer). The `Native tests (iOS)` workflow runs them on pushes that touch `ios/`, and every TestFlight build runs them first and stops if they fail. To make native logic testable, put it in a header-only file free of React Native (as `AudioClipWriter.h` is) and include that from the module. When you change native code that writes files, runs on more than one queue, or calls an initializer that can return nil, add or extend a test there that exercises the change, including concurrent calls the way JS makes them.
- **Details:** unit/component/integration conventions — factory overrides, `userEvent` vs `fireEvent`, mocking, running a single test — in `agent-docs/testing/` (start with `test-core.md`); end-to-end (Detox + Maestro) in `agent-docs/testing/e2e.md`; scroll performance benchmarking (Android) in `agent-docs/testing/scroll-benchmarking.md`

## Code Style & Conventions

- ESLint config extends Airbnb with custom rules (`.eslintrc.js`)
- Double quotes for strings
- Spaces inside parentheses: `if ( condition ) { }`
- Max line length: 100 characters
- No console statements in production (removed via Babel plugin)
- Arrow functions for React components: `const MyComponent = () => { };`
- i18next string literal checking enforced - use `t()` for all user-facing text
- Prefer TypeScript for new files (partial adoption, not required)
- Husky pre-push hook (`.husky/pre-push`) runs only when pushing to `main` and checks only files changed in commits not yet on `main`: eslint `--fix`, rubocop, and i18n regeneration when `.ftl` files changed. If anything gets rewritten, the push fails so you can commit the changes.

**Details:** TypeScript conventions (interface-vs-type, leftover Flow-annotated `.js` files) in `agent-docs/conventions/typescript.md`.

## Authentication & OAuth

- OAuth flow uses `inaturalistjs` library
- JWT tokens stored in react-native-sensitive-info (secure storage)
- Support for Apple Sign-In, Google Sign-In, and email/password
- User state managed in Zustand and persisted to MMKV
- JWT included in API requests via custom headers

## Logging & Error Handling

- Custom logger: `react-native-logs.config.ts`
- Sentry-style error tracking with Grafana integration
- **The shipped app's log is readable from a checkout, with no `.env` and no
  credentials.** Every logger line from a non-dev build is sent, in
  batches (`sharedHelpers/firebaseBatch.ts`; `AppLogBatch.h` for native lines),
  to a Firebase Realtime Database that allows unauthenticated reads, and
  `scripts/app_log.py` defaults to it. Read it before theorising about a
  field bug — it is the only record of what the app actually did:
  ```bash
  python3 scripts/app_log.py                   # grouped summary of recent entries
  python3 scripts/app_log.py --level error     # errors only
  python3 scripts/app_log.py --grep slow_ui    # entries matching a regex
  python3 scripts/app_log.py --detail 3        # full entries behind summary group 3
  python3 scripts/app_log.py --dump log.json   # everything, for analysis
  ```
  Never run `--clear`. Entries carry the `commit` they came from, so check
  whether a crash predates the fix before chasing it.
- **TestFlight crash reports** (tester comments, build, device, and the crash
  log when the device uploaded one) come from App Store Connect:
  `python3 scripts/testflight_crashes.py` (`--log N` prints one report's log).
  Needs the App Store Connect API key variables in the environment or `.env`.
- **Naming the app's own frames** in those crash logs, in `.ips` files from a
  device, and in the app log's MetricKit stacks: TestFlight builds go up
  without symbols, so those frames are bare offsets. Each TestFlight run saves
  a `symbols-<build>` artifact (90 days); for any build, the `iOS symbols`
  workflow (`.github/workflows/ios-symbols.yml`, input `build`) rebuilds the
  symbol table and dSYM from the commit that built it. Unzip the artifacts into
  `scripts/.symbols`, then `python3 scripts/symbolicate.py crash.ips` or
  `python3 scripts/symbolicate.py --log`.
- **Battery use** comes from iOS MetricKit, once a day per device:
  `python3 scripts/power_report.py` tabulates `metrickit_daily` (CPU, GPU,
  location, network, disk writes), `metrickit_signpost` (the same split by
  screen and by activity such as Audio ID listening, marked through
  `ios/iNaturalistReactNative/PowerProfile.h`), and the CPU and disk-write
  exception reports with their stacks. Those stacks are summarized from
  every sample (top self and inclusive functions, heaviest whole stacks), but
  their JavaScript is all Hermes interpreter frames. For that, Hermes's
  sampling profiler runs continuously at 5 Hz while the app is in front
  (`ios/iNaturalistReactNative/CpuProfiler.mm`): `js_cpu_summary` every 15
  minutes in front and on backgrounding once there are 150 JS samples, carried
  over between visits to the app (`visits`) until then, and a faster `cpu_profile` burst
  when the app uses over ~60% of a core for half a minute. Both name the hot
  JS functions and stacks, with per-thread CPU and `main.jsbundle`
  line:column positions (`python3 scripts/app_log.py --grep 'js_cpu|cpu_prof'`).
  The `symbols-<build>` artifact also holds that build's Metro source map
  (`<build>.jsbundle.map.gz`), and `python3 scripts/symbolicate.py --js`
  rewrites those positions as source files and lines.
- **The subject detector on the Neural Engine**: each phone first runs 36
  of the photos it detects on CoreML too, and logs one `subject_coreml_trial` line:
  time and CPU time per photo each way, how far apart the boxes were, what CoreML
  ran, and whether it `passed`. If so CoreML detects from then on, with the CPU for
  any run that fails (`ios/iNaturalistReactNative/SubjectModelTrial.h`). A new model
  or iOS version starts over. `subject_coreml_open` logs the time and memory opening
  it took, and `onCoreML` in `subject_detection_timing` how many photos it detected.
- **What holds memory**: release builds log heap profiles as flame-graph
  stacks. `js_heap_profile` is Hermes's sampling heap profiler, run in windows
  (`sharedHelpers/heapProfile.ts`): JS objects still alive by the JS stack
  that allocated them. `native_heap_profile` samples malloc all the time
  (`ios/iNaturalistReactNative/HeapProfiler.mm`) and reports what's still
  alive at each JS window and at each new memory high water. `python3 scripts/heap_profile.py` lists them; `--kind js|native
  --top 30 --svg out.svg --fetch-symbols` adds them up, names the frames from
  the build's `symbols-<build>` artifact and draws a flame graph.
- **Memory that jumps**: `memory_jump` (`sharedHelpers/memoryWatermark.ts`) logs
  the footprint growing 250 MB between two samples, with what each native counter
  did and the memory by type. When a map was loading, `memory_jump_after` logs the
  same about 30 seconds later and once that map has closed (`mapClosed`), beside
  the footprint before the jump (`beforeMB`) and at it (`jumpMB`).
- **Memory held in the background**: `memory_background`, on leaving the app, logs
  the footprint then (`leavingMB`) and after the caches are cleared, with the
  memory by type. `suspendedMemoryMB` in `metrickit_daily` is iOS's average for
  the day, and `bgMemoryPressureExits` how often it closed the app to free memory.
- **What the app downloads and uploads**: `perf_net` lines
  (`sharedHelpers/networkStats.ts`, counted natively in
  `ios/iNaturalistReactNative/NetworkStats.h`) total requests and MB by source,
  host and photo size or API resource, about every 10 minutes and on
  backgrounding, with how many photos downloaded ahead were ever shown
  (`python3 scripts/app_log.py --grep perf_net`).
- **What the app writes to disk**: `perf_disk` lines
  (`sharedHelpers/diskWriteStats.ts`) total MB by screen and known writer, and
  `changedFolders` names the folders holding files written since the last line,
  whoever wrote them: `new` is the MB of files created, `changed` the size of
  older files of which any part may have been written. `gpuSec` beside each
  screen's `sec` is the GPU's time on the app's work while it was shown.
- **UI responsiveness markers**, written by `sharedHelpers/uiDelayTracker.ts`
  and searchable in that log: `slow_screen_transition` (tap to rendered
  screen) and `slow_ui_work`. `button_stuck_processing` and
  `button_stuck_loading` cover a responsive thread and a control that has
  latched. On iOS, `perf_transition_js` names the JS functions sampled
  during each slow transition, slow UI work and launch (`launch > screen`), by
  `from > to` label.
- **What sets off React's updates**: `perf_render` (`sharedHelpers/renderStats.ts`)
  counts updates by screen about every 10 minutes and on backgrounding, and, for
  one update in ten, names the topmost component that rendered (`starters`, under
  its closest named parent) with how many components rendered or mounted under it.
- **Sentinel files** (`sharedHelpers/sentinelFiles.ts`) - Debug difficult hardware issues:
  - Created at flow start, deleted on success
  - Log stages during flow (e.g., camera permissions, save photo, location fetch)
  - Orphaned files logged as errors to Grafana on next app launch
  - Example: Camera flow tracks freezing, location stalls, photo save failures

## Environment Configuration

- `.env` files contain secrets and config (not in repo)
  - `.env` - Production
  - `.env.staging` - Staging environment
  - `env.example` - Template with all required variables
- Key variables: `API_URL`, OAuth client IDs, Firebase configs, model file names
- Platform-specific configs:
  - iOS: `GoogleService-Info.plist`
  - Android: `google-services.json`, `keystore.properties`

## Git Workflow

- Issues are tracked in Linear with `MOB-` identifiers
- Branch naming: `mob-{number}-{short-description}` (e.g., `mob-123-fix-upload-crash`)
- Commit messages: Imperative mood, describe user impact
- Include `Closes MOB-123` in the commit body to auto-close issues
- Husky pre-push hook runs linters automatically
- Main branch: `main`

## Accessibility

- eslint-plugin-react-native-a11y enforces accessibility rules
- Use `accessibilityLabel`, `accessibilityHint`, `accessibilityRole` props
- Hints written in third person singular ending with period: "Opens the camera."
- Test with VoiceOver (iOS) and TalkBack (Android)

## Agent Docs (`agent-docs/`)

In-depth architecture and convention docs for both humans and AI agents. Read the relevant doc before exploring or modifying a subsystem — it captures patterns that aren't obvious from the code alone.

- `architecture/` — `upload-system.md`, `navigation-patterns.md`, `api-layer.md`, `realm-and-zustand.md` (includes working with Realm objects in the React layer), `match-v2.md` (the Match V2 module contract, order and conventions), `video-stabilization.md` (the Video Stabilizer tool: native/JS split, camera-path model, approaches weighed)
- `conventions/` — `component-conventions.md`, `i18n-conventions.md`, `import-aliases.md`, `typescript.md`, `nativewind-v4.md` (className resolution gotchas from the NativeWind 2→4 migration)
- `testing/` — `test-core.md`, `test-components.md`, `integration-test-analysis.md`, `e2e.md` (Detox + Maestro + iOS verification), `scroll-benchmarking.md` (measuring list scroll performance on Android)

## Common Pitfalls

1. **Build issues:** Run `npm start -- --reset-cache` or `npx react-native clean-project`
2. **Realm schema changes:** Always increment `schemaVersion` and provide migration
3. **Translation missing:** Run `npm run translate` after updating `strings.ftl`
4. **Import paths:** Use module aliases, not relative paths (enforced by `module-resolver/use-alias` rule)
5. **Icon changes:** Run `npm run icons` and rebuild (can't hot reload assets)
6. **M-series Mac Android builds:** May need specific NDK version (see `android/build.gradle`)
7. **i18next in tests:** Must initialize with `await initI18next()` in `beforeAll`
8. **Detox simulator:** Create simulator matching `.detoxrc.js` config in Xcode
