# TestFlight from CI (fork only)

`.github/workflows/testflight-ios.yml` builds the iOS app on a GitHub macOS
runner and uploads it to TestFlight, so a build can reach a phone with no local
Mac involved. `testflight-ios-auto.yml` dispatches it once `main` has gone 2
minutes without a push; it can also be run by hand:

```bash
gh workflow run testflight-ios.yml -R nebotron/iNaturalistReactNative
gh run watch -R nebotron/iNaturalistReactNative
```

App Store Connect takes 5–15 minutes to process an upload before the build shows
up in TestFlight.

## What a build does

1. `ios-js-bundle.yml` builds the JS bundle on Linux, during the 2-minute wait
   when a push started it, and caches it by commit.
2. `plan` hashes everything the native code is made from
   (`.github/scripts/ios_native_fingerprint.sh`; `--list` shows the files).
3. If an earlier build's native archive has that hash, the `repack` job puts the
   new bundle, fonts, models and build number into it, signs and uploads,
   compiling nothing.
   Otherwise the `testflight` job compiles an archive, unsigned and without
   JavaScript, finishes it the same way, and caches it (encrypted, since `.env`
   values are compiled in) for later builds.

A build from `main` cancels itself if a newer commit's build has already been
uploaded (`.github/scripts/stop_if_outdated.sh`, checked when a Mac picks it up
and again before uploading), since a slow build of older code would otherwise
get the later build number. Builds don't wait for each other.

A file the fingerprint doesn't know counts as native, so an unknown file costs a
full build rather than shipping a stale binary. Add a path to its `js_only` list
only if it can't affect anything but `main.jsbundle` and `assets/`. Fonts and the
`.onnx`, `.data*` and `.bin` files in `ios/iNaturalistReactNative` count by name
only (`--resources` lists them): the repack copies in the current ones, so only
adding, renaming or removing one needs a full build.

`-f native=true` compiles even when an archive could be reused. `-f upload=false`
is a dry run, which exports the `.ipa` and checks its signature, entitlements and
versions without sending it to Apple; use it to test changes to the build:

```bash
gh workflow run testflight-ios.yml --ref my-branch -f upload=false
```

## How signing works

There are no certificates or provisioning profiles in the repo or in secrets.
The archive is made unsigned; `.github/scripts/ios_release.sh finish` signs it
with the app's entitlements, which the export reads before signing again for
distribution. `xcodebuild -exportArchive -allowProvisioningUpdates` plus an App Store Connect API key lets the
runner create a cloud-managed distribution certificate and the App Store
profiles for `com.benhannel.inat.dev` and its extensions on demand, and
renew them when they expire. Nothing has to be exported from a Mac.

A profile needs an App ID, and the export can't be relied on to register a new
target's: for the progress widget it failed with only "Automatic signing cannot
register bundle identifier". So `plan` registers every bundle ID in the Xcode
project that Apple doesn't have (`.github/scripts/asc_diagnose.rb`), and stops
the build with Apple's reason if it's refused.

That only works because the **Release** build configurations no longer pin
`CODE_SIGN_IDENTITY = "Apple Development"` (upstream pins it in both Debug and
Release). With the pin gone, automatic signing still picks a development
identity for a local `npm run ios:release` device build and a distribution
identity when archiving. **Keep that deletion when rebasing onto upstream** or
archives will come out development-signed.

## Build numbers

`CFBundleVersion` is a literal in `ios/iNaturalistReactNative/Info.plist`, while
the share extension generates its version from `CURRENT_PROJECT_VERSION`. The
workflow sets both, in the finished archive, to a UTC timestamp (`2026.0911.143005`), which is unique and
always increasing, so no version bump ever gets committed and the `fastlane tag`
lane's build numbers stay untouched.

## Required repository secrets

| Secret | What it is |
| --- | --- |
| `ASC_KEY_ID` | App Store Connect API key ID |
| `ASC_ISSUER_ID` | App Store Connect API issuer ID |
| `ASC_KEY_BASE64` | base64 of `AuthKey_<ASC_KEY_ID>.p8` |
| `DOTENV_BASE64` | base64 of the production `.env` |
| `GOOGLE_SERVICE_INFO_PRODUCTION_BASE64` | base64 of `ios/GoogleService-Info.production.plist` |

Refresh either file-backed secret after changing it locally:

```bash
base64 < .env | tr -d '\n' \
  | gh secret set DOTENV_BASE64 -R nebotron/iNaturalistReactNative
```

The API key is generated once in App Store Connect under Users and Access →
Integrations → App Store Connect API, as a Team Key with the **Admin** role
(Admin is what allows the runner to create the distribution certificate). The
`.p8` can only be downloaded once.

## One-time App Store Connect setup

1. An app record for `com.benhannel.inat.dev` must exist, or the upload fails
   with "no suitable application records were found".
2. TestFlight → Internal Testing group, with automatic distribution enabled, so
   each new build reaches the phone without any clicking.
3. Internal testing needs no Beta App Review, no App Privacy answers, and no
   screenshots. `ITSAppUsesNonExemptEncryption` is already `false` in
   `Info.plist`, so there is no per-build export compliance prompt either.
