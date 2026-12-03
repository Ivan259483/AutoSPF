# AutoSPF mobile dependency security audit

November 25, 2026

The mobile npm audit fell from **26 findings to 3**, clearing both critical findings and 11 of 14 high findings. The three remaining high entries come from the same Expo Router deep-link parsing chain. Expo SDK 57 passed all 21 Expo Doctor checks, and Metro served full development bundles for both platforms. Physical-device behavior, signed APK/IPA artifacts, and EAS credentials remain unverified.

## Baseline and validation

`mobile` is a standalone npm package inside the AutoSPF repository. The root manifest has no npm workspaces. Mobile owns its manifest and v3 lockfile, uses `expo-router/entry`, and uses Expo's default Metro and Babel configuration. There are no custom Metro or Babel config files. Validation ran on macOS with Node `26.13.0` and npm `11.20.0`. The initial worktree already had changes to `mobile/package.json` and `mobile/package-lock.json` from the SDK 57 dependency alignment. The audit took those files as its baseline.

| Check | Before | After |
| --- | --- | --- |
| `npm audit` | 26 (1 low, 9 moderate, 14 high, 2 critical) | 3 (3 high) |
| `npm audit --omit=dev` | 19 (1 low, 4 moderate, 12 high, 2 critical) | 3 (3 high) |
| `npm ls --depth=0` and `npm ls --all` | Clean | Clean |
| `npx expo install --check` | Dependencies up to date | Dependencies up to date |
| `npx expo-doctor@latest` (`1.21.8`) | 21/21 | 21/21 |
| TypeScript | `npm run typecheck` passed | `npm run typecheck` and `npx tsc --noEmit` passed |
| `npm run lint` | 108 errors, 100 warnings | Identical output, including existing React Compiler rule findings |
| All mobile test files | 192 passed, 3 failed, 195 total | Same 192 passed and same 3 failed. All 11 named `test:*` scripts passed |
| iOS production export | Passed, 7,574,439 byte Hermes bundle, 50 assets | Passed, 7,606,341 byte Hermes bundle, 50 assets |
| Android production export | Passed, 7,808,586 byte Hermes bundle, 54 assets | Passed, 7,839,820 byte Hermes bundle, 54 assets |
| Metro cache-cleared startup | User reported startup and QR generation | Status reported running. Both platform manifests advertised SDK `57.0.0` and both full development bundle requests returned HTTP 200 |
| Installation script review | Three pending | Three pending, zero approvals. Clean `npm ci --ignore-scripts` installed 993 packages |
| Native project generation | Not rerun for the baseline | `expo prebuild --no-install` generated both projects in a temporary copy |
| Physical devices and signed builds | Unverified | Unverified |

The three existing test failures cover the reserved error-space assertion on reset password, a source assertion around the tracker step resolver, and the expected `Other` vehicle type when a model requires classification review. The tracker still defines and calls `resolveStep`. The vehicle helper still leaves the type blank for a review-required result and retains `pricingCategory: null`. These assertions were already failing before the audit.

Comparable Hermes exports grew by 31,902 bytes on iOS and 31,234 bytes on Android, about 0.42% and 0.40%. The two exports and Metro completed without unresolved-module or Metro configuration errors. The timings came from different cache states, so they do not establish a startup speed change. Device memory, render performance, and crash behavior were outside the local measurements.

## Dependency changes and root causes

Most findings came from stale entries in transitive trees used by Expo tooling, Firebase's full SDK distribution, the Socket.IO transport, and ESLint. Axios was the only directly declared runtime dependency whose installed version was itself vulnerable. npm also reports parent packages whose installed dependency chain includes a vulnerable package. The 26 npm entries represent 64 distinct advisory IDs and several parent entries with no independent advisory.

I reviewed `npm audit fix --dry-run` before updating the lockfile. I staged compatible updates in a temporary copy, then ran the non-force, lockfile-only audit fix there to pick up the remaining compatible brace-expansion update. In the app manifest, the Axios minimum increased from `^1.14.0` to `^1.20.0`. The lockfile resolves `1.21.1`. Two overrides are scoped to the parent that needs them:

- `@expo/fingerprint → minimatch@11.0.1`. Expo SDK 57's published fingerprint package requires 10.x. The advisory fix starts at 11.0.1. The fingerprint package uses the `Minimatch` export retained in 11, and fingerprint generation passed for both platforms before and after. The number of fingerprint sources stayed at 131 for iOS and 132 for Android. [Minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)
- `@firebase/firestore → @grpc/grpc-js@1.13.6`. The published Firestore constraint is `~1.9.0`. The latest 1.9 patch, `1.9.16`, covers the first two advisories, and `1.13.6` covers the other two. Local gRPC descriptor loading and Firebase's Node Firestore entry point passed. Both native source maps omit Firestore and gRPC. [gRPC advisory](https://github.com/advisories/GHSA-m9gg-hp2v-232j)

Both critical npm entries were cleared. `shell-quote` moved from `1.8.3` to `1.12.0` through React DevTools, and `websocket-driver` moved from `0.7.4` to `0.8.0` through Firebase Database's Node transport. Both are absent from the iOS and Android bundle source maps. The high entries cleared were `@grpc/grpc-js`, `@xmldom/xmldom`, `axios`, `brace-expansion`, `follow-redirects`, `form-data`, `js-yaml`, `protobufjs`, `socket.io-parser`, `ws`, and `zod`. [Shell quote advisory](https://github.com/advisories/GHSA-w7jw-789q-3m8p) [WebSocket driver advisory](https://github.com/advisories/GHSA-xv26-6w52-cph6) [Axios release notes](https://github.com/axios/axios/releases/tag/v1.20.0)

The application dependency list has no removals or replacements. The lockfile removed two nested duplicates of `@babel/code-frame` and the now-unused `@protobufjs/inquire`. The patched gRPC dependency added `@js-sdsl/ordered-map@4.4.2`. The resolved versions of Expo `57.0.34`, Expo Router `57.0.32`, React `19.2.3`, React Native `0.86.3`, Firebase `12.13.0`, React Query `5.100.10`, and Socket.IO Client `4.8.3` were retained. The lockfile also retained the resolved versions of the Expo native modules. The dependency tree had one resolved version each of React, React Native, Reanimated, Worklets, Screens and SVG.

### Remaining Expo Router chain

`mobile → expo-router@57.0.32 → query-string@7.1.3 → decode-uri-component@0.2.2` accounts for all three remaining high entries. Both native source maps contain the chain. Expo Router's linking code parses URL parameters, so malformed input reaching that path is a plausible availability concern. Device impact was not measured. The advisory fixes for the decoder start at `0.5.0` and `0.5.1`, respectively. The patched decoder exports an ESM default and falls outside `query-string@7`'s `^0.2.2` range. `query-string@10` also uses an ESM default, while SDK 57 Router consumes `parse` and `stringify` from the CommonJS namespace. Either drop-in override would change the interface the caller expects. npm's suggested Router release, `58.0.32`, crosses the SDK boundary. [Decoder advisory CVE-2026-45822](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr) [Decoder advisory CVE-2026-118664](https://github.com/advisories/GHSA-qr28-fpjm-wq7f)

Use app-generated, bounded links for release and device testing. Where a controlled redirect service issues links, reject oversized or malformed parameters there. That reduces exposure for links it generates. Directly opened links still reach the bundled parser. Recheck for a supported SDK 57 Router backport before release, or address the chain in a separately authorized SDK migration.

## Install script review

The npm registry tarballs matched the lockfile's integrity values. The reviewed script files or declarations matched the installed copies. `npm install-scripts ls` still lists all three. None needed approval for the clean install, Expo checks, native project generation, bundles or Metro requests exercised here. [npm install scripts documentation](https://docs.npmjs.com/cli/v11/commands/npm-install-scripts/)

| Package and chain | Script behavior | Decision and evidence |
| --- | --- | --- |
| `@firebase/util@1.15.1` via `firebase → @firebase/app` and `@firebase/auth` | Google's npm release reads optional `FIREBASE_WEBAPP_CONFIG`, may retrieve Firebase web configuration, and writes generated default config and emulator values into the installed package. | Firebase App/Auth need the package. AutoSPF passes explicit configuration to `initializeApp()`. Clean install left the default helper undefined and both bundles compiled with the React Native Auth entry. The script is unnecessary for this explicit configuration. An independent Util version override would cut across exact Firebase subpackage pins. |
| `protobufjs` via `firebase → @firebase/firestore → @grpc/proto-loader` | The upstream postinstall checks dependent manifest version syntax and can print a compatibility warning. It does not generate runtime artifacts. | Updated `7.5.8 → 7.6.6`. Offline gRPC descriptor loading passed with scripts skipped. No Firestore, protobufjs, or gRPC modules appeared in either native source map. |
| `unrs-resolver@1.11.1` via `eslint-config-expo → eslint-import-resolver-typescript` | The upstream `napi-postinstall` helper checks the host binding. Its fallback can install or fetch a missing platform binding. | The platform optional binding was installed by npm and resolved TypeScript on this host with scripts skipped. ESLint ran with its baseline result. If a different host cannot load the binding, verify npm installed optional platform dependencies before considering a version-pinned approval. |

## Source and runtime verification

The source scan parsed 185 app source files and 1,160 static import, export, or literal require references. It found 39 imported external package roots, all declared. Mobile imports its own `src/lib/vehicleFormState.ts` and uses Expo Router for navigation. The native source maps contain the mobile vehicle helper and show no backend helper or direct `@react-navigation/native` imports. The app source scan found zero direct Node built-in imports. Native bundle resolution used the React Native Firebase Auth entry, Axios's ESM bundle and Socket.IO's platform-compatible transport paths. Offline checks exercised Axios XHR adapter selection and a Socket.IO encode/decode round trip.

Source inspection found existing calls to Expo's deprecated `Constants.appOwnership` and `ImageManipulator.manipulateAsync`, and booking imports the supported `expo-file-system/legacy` entry point. All compiled on SDK 57. A clean install still reports the existing deprecated transitive `text-encoding@0.7.0` from the QR-code library. System status and QC polling effects clear their timers on cleanup, and the Axios client already shares identical in-flight GET requests. The local checks did not produce evidence that changing these paths would improve measured runtime stability.

The credential-pattern scan surfaced Firebase's public client configuration in `src/config/env.ts`. Firebase documents that its client API key identifies the project and should be restricted appropriately. App authentication and access controls still matter. The scan found no private key blocks or matching server-only token patterns in mobile source and config. The existing iOS transport configuration permits arbitrary loads and the project supports LAN HTTP development. Use HTTPS for preview and production API and WebView traffic. A narrower release transport policy requires native testing of those existing flows. [Firebase API key guidance](https://firebase.google.com/docs/projects/api-keys)

The configured HTTPS `/health` endpoint returned HTTP 200 with `status: ok`. That was a read-only host connectivity probe. Authentication, registration, OTP, biometrics, vehicle management, booking, reservations, payments and receipts, AI damage detection and AR, tracking, and notifications still need smoke testing on a device using test accounts and data. The exported bundles and existing tests cover compilation and selected logic. They do not exercise native permissions, network behavior over Wi-Fi, signed credentials, or production data flows.

## Android and iOS build readiness

The local EAS profile parser resolved Android `preview` to an internal APK, Android `production` to the store profile with automatic version increment and the default AAB output, iOS `preview` to internal distribution, and iOS `production` to store distribution with automatic version increment. Local prebuild generated both native projects and verified the Android package, iOS bundle identifier, Face ID permission text, and iOS push entitlement. App version `1.0.0`, the remote version source, project ID, and EAS association still come from the existing configuration. EAS CLI profile verification reached an Expo account login requirement. Ownership, Apple signing, provisioning, and build artifacts remain unverified. No cloud build or update was triggered. [EAS profiles](https://docs.expo.dev/build/eas-json/) [Android APK profiles](https://docs.expo.dev/build-reference/apk/)

Use an SDK 57-compatible Expo Go client for basic smoke testing. Expo Go on Android cannot test remote push notifications, and Expo Go on iOS cannot test Face ID. Exercise those in a signed native build. The existing `development` profile sets `developmentClient: true`, and a dedicated development build would require adding Expo's `expo-dev-client` library first. The preview and production profiles do not require it. [Expo Go version matching](https://docs.expo.dev/troubleshooting/expo-go-version-mismatch/) [SDK 57 notifications](https://docs.expo.dev/versions/v57.0.0/sdk/notifications/) [SDK 57 local authentication](https://docs.expo.dev/versions/v57.0.0/sdk/local-authentication/) [Development builds](https://docs.expo.dev/develop/development-builds/introduction/)

## Git and reproduction

Audit changes are limited to `mobile/package.json`, `mobile/package-lock.json`, and this report. Relative to the saved pre-audit copies, the manifest changed by 10 additions and 2 deletions, and the lockfile by 202 additions and 210 deletions. The full working tree diff also includes the pre-existing dependency alignment. There were no Git commits or pushes.

Reproduce the checks from the standalone mobile package. The audit and full lint and test suite currently return nonzero for the findings recorded above. Run the commands individually to see all results.

```sh
cd ~/Desktop/AutoSPF/mobile
npm ci --ignore-scripts
npm install-scripts ls
npm audit
npm audit --omit=dev
npm ls --depth=0
npx expo install --check
npx expo-doctor@latest
npx tsc --noEmit
npm run lint
node --experimental-strip-types --test tests/*.test.mjs tests/*.test.ts
autospf_export_dir=$(mktemp -d)
npx expo export --platform ios --output-dir "$autospf_export_dir/ios"
npx expo export --platform android --output-dir "$autospf_export_dir/android"
npx expo start --clear --lan
```

When authorized to use the existing EAS account, inspect the profiles before any build. These commands resolve configuration and do not start a build.

```sh
npx eas-cli@27.11.0 config --platform android --profile preview
npx eas-cli@27.11.0 config --platform android --profile production
npx eas-cli@27.11.0 config --platform ios --profile preview
npx eas-cli@27.11.0 config --platform ios --profile production
```

With release-owner approval and the existing EAS credentials, the corresponding build commands are:

```sh
npx eas-cli@27.11.0 build --platform android --profile preview
npx eas-cli@27.11.0 build --platform android --profile production
npx eas-cli@27.11.0 build --platform ios --profile preview
npx eas-cli@27.11.0 build --platform ios --profile production
```

## Baseline npm findings

Production and development describe npm lockfile reachability. A production dependency can be host tooling or a Node-only entry point. The runtime column reflects the app imports and native source maps. Parent findings inherit the advisory IDs of their downstream packages.

| npm entry | npm severity | Dependency type and scope | Installed before → after | Representative chain and runtime relevance |
| --- | --- | --- | --- | --- |
| `@babel/core` | low | Transitive, production | `7.29.0` → `7.29.13` | expo → @expo/metro-config → @babel/core. Babel runs on the build host. Resolved. |
| `@expo/fingerprint` | moderate | Transitive, production | `0.20.17` → `0.20.17` | expo → @expo/fingerprint → minimatch. Build fingerprint calculation runs on the host. Resolved. |
| `@grpc/grpc-js` | high | Transitive, production | `1.9.15` → `1.13.6` | firebase → @firebase/firestore → @grpc/grpc-js. Firestore’s Node transport is absent from native bundles. Resolved. |
| `@typescript-eslint/eslint-plugin` | moderate | Transitive, development | `8.59.3` → `8.74.0` | eslint-config-expo → @typescript-eslint/eslint-plugin → type-utils or utils. ESLint build-host tooling. Resolved. |
| `@typescript-eslint/parser` | moderate | Transitive, development | `8.59.3` → `8.74.0` | eslint-config-expo → @typescript-eslint/parser → typescript-estree. ESLint build-host tooling. Resolved. |
| `@typescript-eslint/type-utils` | moderate | Transitive, development | `8.59.3` → `8.74.0` | eslint-config-expo → @typescript-eslint/eslint-plugin → @typescript-eslint/type-utils → typescript-estree or utils. ESLint build-host tooling. Resolved. |
| `@typescript-eslint/typescript-estree` | moderate | Transitive, development | `8.59.3` → `8.74.0` | eslint-config-expo → @typescript-eslint/parser → @typescript-eslint/typescript-estree → minimatch. ESLint build-host tooling. Resolved. |
| `@typescript-eslint/utils` | moderate | Transitive, development | `8.59.3` → `8.74.0` | eslint-config-expo → eslint-plugin-expo → @typescript-eslint/utils → typescript-estree. ESLint build-host tooling. Resolved. |
| `@xmldom/xmldom` | high | Transitive, production | `0.8.13` → `0.8.15` | expo → @expo/cli → @expo/plist → @xmldom/xmldom. Native project configuration and plist processing run on the host. Resolved. |
| `axios` | high | Direct, production | `1.16.1` → `1.21.1` | mobile → axios. Bundled REST client. Node HTTP/2 and proxy paths are outside the native adapter. Shared configuration hardening remains relevant. Resolved. |
| `brace-expansion` | high | Transitive, development | `5.0.6`, `1.1.14` → `5.1.0`, `1.1.22` | eslint-config-expo → TypeScript ESLint → minimatch → brace-expansion, plus ESLint → minimatch → brace-expansion. Build-host glob matching. Resolved. |
| `decode-uri-component` | high | Transitive, production | `0.2.2` → `0.2.2` | expo-router → query-string → decode-uri-component. Bundled URL decoding. Both advisories remain. |
| `engine.io-client` | moderate | Transitive, production | `6.6.4` → `6.6.8` | socket.io-client → engine.io-client → ws. The client is bundled. Native source maps omit its Node ws transport. Resolved. |
| `expo` | moderate | Direct, production | `57.0.34` → `57.0.34` | mobile → expo → @expo/fingerprint → minimatch. Parent entry propagated from Expo fingerprint tooling. Resolved. |
| `expo-router` | high | Direct, production | `57.0.32` → `57.0.32` | mobile → expo-router → query-string → decode-uri-component. Bundled router consumes incoming URL parameters. Remaining. |
| `follow-redirects` | high | Transitive, production | `1.16.0` → `1.16.3` | axios → follow-redirects. Axios’s Node redirect dependency is absent from native bundles. Resolved. |
| `form-data` | high | Transitive, production | `4.0.5` → `4.0.6` | axios → form-data. Axios’s Node multipart dependency is absent from native bundles. Resolved. |
| `js-yaml` | high | Transitive, production | `4.1.1` → `4.3.2` | expo → @expo/cli → @expo/xcpretty → js-yaml, and ESLint → @eslint/eslintrc → js-yaml. Node configuration and build log tooling. Resolved. |
| `minimatch` | moderate | Transitive, production and development | `10.2.6`, `10.2.5` → `11.0.1`, `11.0.9` | expo → @expo/fingerprint → minimatch, and eslint-config-expo → TypeScript ESLint → minimatch. Build-host glob handling. Resolved. |
| `protobufjs` | high | Transitive, production | `7.5.8` → `7.6.6` | firebase → @firebase/firestore → @grpc/proto-loader → protobufjs. Node Firestore transport is absent from native bundles. Resolved. |
| `query-string` | high | Transitive, production | `7.1.3` → `7.1.3` | expo-router → query-string → decode-uri-component. Bundled parsing and serialization for Router links. Remaining. |
| `shell-quote` | critical | Transitive, production | `1.8.3` → `1.12.0` | expo → @expo/cli → react-devtools-core → shell-quote. React DevTools host dependency is absent from native bundles. Resolved. |
| `socket.io-parser` | high | Transitive, production | `4.2.6` → `4.2.7` | socket.io-client → socket.io-parser. Bundled realtime event decoding. Resolved. |
| `websocket-driver` | critical | Transitive, production | `0.7.4` → `0.8.0` | firebase → @firebase/database → faye-websocket → websocket-driver. Firebase Database’s Node transport is absent from native bundles. Resolved. |
| `ws` | high | Transitive, production | `8.18.3`, `7.5.10` → `8.21.3`, `7.5.14` | react-native → ws and socket.io-client → engine.io-client → ws. Node WebSocket transport is absent from native bundles. Metro host transport remains relevant. Resolved. |
| `zod` | high | Transitive, development | `3.25.76` → `4.6.7` | eslint-config-expo → eslint-plugin-react-hooks → zod. ESLint build-host validation. Updated within the parent’s declared 3.x or 4.x peer range. Resolved. |

## Advisory ranges and first patched releases

The table records each affected branch from the baseline npm audit. Severity is from npm’s advisory record, which can differ from the current GitHub score or the aggregate package severity above. The versions are published fixes for the installed branch. The preceding table records the version actually selected.

| Package | npm advisory severity | Affected range | First patched release | Advisory |
| --- | --- | --- | --- | --- |
| `@babel/core` | low | `<=7.29.0` | `7.29.6` | [GHSA-4x5r-pxfx-6jf8 / CVE-2026-49356](https://github.com/advisories/GHSA-4x5r-pxfx-6jf8) |
| `@grpc/grpc-js` | high | `<1.9.16` | `1.9.16` | [GHSA-5375-pq7m-f5r2 / CVE-2026-48068](https://github.com/advisories/GHSA-5375-pq7m-f5r2) |
| `@grpc/grpc-js` | high | `<1.9.16` | `1.9.16` | [GHSA-99f4-grh7-6pcq / CVE-2026-48069](https://github.com/advisories/GHSA-99f4-grh7-6pcq) |
| `@grpc/grpc-js` | high | `<1.13.6` | `1.13.6` | [GHSA-m9gg-hp2v-232j / CVE-2026-101916](https://github.com/advisories/GHSA-m9gg-hp2v-232j) |
| `@grpc/grpc-js` | low | `<1.13.6` | `1.13.6` | [GHSA-f596-whhp-79r4 / CVE-2026-101915](https://github.com/advisories/GHSA-f596-whhp-79r4) |
| `@xmldom/xmldom` | moderate | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-6gmq-8vp8-gcm6 / CVE-2026-83610](https://github.com/advisories/GHSA-6gmq-8vp8-gcm6) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.13` | `0.8.14` | [GHSA-w2rr-34g9-rvrj / CVE-2026-83607](https://github.com/advisories/GHSA-w2rr-34g9-rvrj) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.13` | `0.8.14` | [GHSA-4w3w-2rp5-g8jm / CVE-2026-83605](https://github.com/advisories/GHSA-4w3w-2rp5-g8jm) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-c7q8-3ch8-vqpv / CVE-2026-83616](https://github.com/advisories/GHSA-c7q8-3ch8-vqpv) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-27p8-2357-5qqv / CVE-2026-83608](https://github.com/advisories/GHSA-27p8-2357-5qqv) |
| `@xmldom/xmldom` | moderate | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-6h8r-xr42-gp59 / CVE-2026-83611](https://github.com/advisories/GHSA-6h8r-xr42-gp59) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-8344-3jmq-59r6 / CVE-2026-83613](https://github.com/advisories/GHSA-8344-3jmq-59r6) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-x4fp-j954-r2f4 / CVE-2026-83619](https://github.com/advisories/GHSA-x4fp-j954-r2f4) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-965w-775f-mr7g / CVE-2026-83615](https://github.com/advisories/GHSA-965w-775f-mr7g) |
| `@xmldom/xmldom` | high | `>=0.7.0 <=0.8.14` | `0.8.15` | [GHSA-93r5-fhx6-vmg9 / CVE-2026-83614](https://github.com/advisories/GHSA-93r5-fhx6-vmg9) |
| `axios` | moderate | `>=1.15.2 <1.18.0` | `1.18.0` | [GHSA-xj6q-8x83-jv6g / CVE-2026-67314](https://github.com/advisories/GHSA-xj6q-8x83-jv6g) |
| `axios` | moderate | `>=1.0.0 <1.18.0` | `1.18.0` | [GHSA-mmx7-hfxf-jppx / CVE-2026-67316](https://github.com/advisories/GHSA-mmx7-hfxf-jppx) |
| `axios` | moderate | `>=1.0.0 <1.18.0` | `1.18.0` | [GHSA-pmv8-rq9r-6j72 / CVE-2026-67312](https://github.com/advisories/GHSA-pmv8-rq9r-6j72) |
| `axios` | moderate | `>=1.13.0 <1.18.0` | `1.18.0` | [GHSA-mwf2-3pr3-8698 / CVE-2026-67318](https://github.com/advisories/GHSA-mwf2-3pr3-8698) |
| `axios` | high | `>=1.15.2 <1.18.0` | `1.18.0` | [GHSA-gcfj-64vw-6mp9 / CVE-2026-67320](https://github.com/advisories/GHSA-gcfj-64vw-6mp9) |
| `axios` | moderate | `>=1.0.0 <1.18.0` | `1.18.0` | [GHSA-7q8q-rj6j-mhjq / CVE-2026-67319](https://github.com/advisories/GHSA-7q8q-rj6j-mhjq) |
| `axios` | moderate | `>=1.7.0 <1.18.0` | `1.18.0` | [GHSA-jqh4-m9w3-8hp9 / CVE-2026-67317](https://github.com/advisories/GHSA-jqh4-m9w3-8hp9) |
| `axios` | moderate | `>=1.15.0 <1.18.0` | `1.18.0` | [GHSA-f4gw-2p7v-4548 / CVE-2026-67315](https://github.com/advisories/GHSA-f4gw-2p7v-4548) |
| `axios` | moderate | `>=1.0.0 <1.18.0` | `1.18.0` | [GHSA-42h9-826w-cgv3 / CVE-2026-67313](https://github.com/advisories/GHSA-42h9-826w-cgv3) |
| `axios` | moderate | `>=1.15.1 <1.18.0` | `1.18.0` | [GHSA-hcpx-6fm6-wx23 / CVE-2026-67321](https://github.com/advisories/GHSA-hcpx-6fm6-wx23) |
| `axios` | moderate | `>=1.7.0 <1.20.0` | `1.20.0` | [GHSA-vh66-26gq-q6x8 / CVE-2026-101908](https://github.com/advisories/GHSA-vh66-26gq-q6x8) |
| `axios` | moderate | `>=1.0.0 <1.20.0` | `1.20.0` | [GHSA-9fr6-4gfg-395g / CVE-2026-101902](https://github.com/advisories/GHSA-9fr6-4gfg-395g) |
| `axios` | high | `>=1.16.1 <1.20.0` | `1.20.0` | [GHSA-c29m-xwm3-cm6r / CVE-2026-101903](https://github.com/advisories/GHSA-c29m-xwm3-cm6r) |
| `axios` | high | `>=1.15.0 <1.20.0` | `1.20.0` | [GHSA-mghh-pgcx-3jjj / CVE-2026-101906](https://github.com/advisories/GHSA-mghh-pgcx-3jjj) |
| `axios` | high | `>=1.15.1 <1.20.0` | `1.20.0` | [GHSA-x97p-jq2g-jp4f / CVE-2026-101909](https://github.com/advisories/GHSA-x97p-jq2g-jp4f) |
| `axios` | high | `>=1.13.0 <1.20.0` | `1.20.0` | [GHSA-3pq3-5fj3-cg6v / CVE-2026-101898](https://github.com/advisories/GHSA-3pq3-5fj3-cg6v) |
| `axios` | high | `>=1.13.0 <1.20.0` | `1.20.0` | [GHSA-542g-h47m-68v8 / CVE-2026-101901](https://github.com/advisories/GHSA-542g-h47m-68v8) |
| `axios` | moderate | `>=1.0.0 <1.20.0` | `1.20.0` | [GHSA-j8rh-479h-cp32 / CVE-2026-101904](https://github.com/advisories/GHSA-j8rh-479h-cp32) |
| `axios` | moderate | `>=1.12.0 <1.20.0` | `1.20.0` | [GHSA-4hqw-qxg8-jxx2 / CVE-2026-101900](https://github.com/advisories/GHSA-4hqw-qxg8-jxx2) |
| `axios` | high | `>=1.15.2 <1.20.0` | `1.20.0` | [GHSA-m8m8-qj5v-23w3 / CVE-2026-101905](https://github.com/advisories/GHSA-m8m8-qj5v-23w3) |
| `axios` | moderate | `>=1.15.0 <1.20.0` | `1.20.0` | [GHSA-44g4-m2mj-wpvx / CVE-2026-101899](https://github.com/advisories/GHSA-44g4-m2mj-wpvx) |
| `brace-expansion` | high | `<1.1.16` | `1.1.16` | [GHSA-3jxr-9vmj-r5cp / CVE-2026-13149](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp) |
| `brace-expansion` | high | `>=3.0.0 <5.0.7` | `5.0.7` | [GHSA-3jxr-9vmj-r5cp / CVE-2026-13149](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp) |
| `brace-expansion` | high | `<1.1.17` | `1.1.17` | [GHSA-mh99-v99m-4gvg / CVE-2026-14257](https://github.com/advisories/GHSA-mh99-v99m-4gvg) |
| `brace-expansion` | high | `>=4.0.0 <5.0.8` | `5.0.8` | [GHSA-mh99-v99m-4gvg / CVE-2026-14257](https://github.com/advisories/GHSA-mh99-v99m-4gvg) |
| `brace-expansion` | high | `>=4.0.0 <5.0.9` | `5.0.9` | [GHSA-rgw5-rvv9-x895 / CVE-2026-69152](https://github.com/advisories/GHSA-rgw5-rvv9-x895) |
| `brace-expansion` | high | `<1.1.18` | `1.1.18` | [GHSA-rgw5-rvv9-x895 / CVE-2026-69152](https://github.com/advisories/GHSA-rgw5-rvv9-x895) |
| `brace-expansion` | moderate | `<1.1.21` | `1.1.21` | [GHSA-q2hr-2g5m-vwhr / CVE-2026-102277](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) |
| `brace-expansion` | moderate | `>=4.0.0 <5.0.12` | `5.0.12` | [GHSA-q2hr-2g5m-vwhr / CVE-2026-102277](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) |
| `brace-expansion` | high | `<1.1.20` | `1.1.20` | [GHSA-qhr7-859c-m2p7 / CVE-2026-102278](https://github.com/advisories/GHSA-qhr7-859c-m2p7) |
| `brace-expansion` | high | `>=4.0.0 <5.0.11` | `5.0.11` | [GHSA-qhr7-859c-m2p7 / CVE-2026-102278](https://github.com/advisories/GHSA-qhr7-859c-m2p7) |
| `brace-expansion` | high | `<1.1.19` | `1.1.19` | [GHSA-6j4f-fj2g-mc7p / CVE-2026-102276](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p) |
| `brace-expansion` | high | `>=4.0.0 <5.0.10` | `5.0.10` | [GHSA-6j4f-fj2g-mc7p / CVE-2026-102276](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p) |
| `decode-uri-component` | moderate | `<=0.4.2` | `0.5.0` | [GHSA-vcc3-ghjq-m6fr / CVE-2026-45822](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr) |
| `decode-uri-component` | high | `<=0.5.0` | `0.5.1` | [GHSA-qr28-fpjm-wq7f / CVE-2026-118664](https://github.com/advisories/GHSA-qr28-fpjm-wq7f) |
| `follow-redirects` | high | `>=1.16.0 <1.16.1` | `1.16.1` | [GHSA-q3jh-wrc6-jgq8 / CVE-2026-111756](https://github.com/advisories/GHSA-q3jh-wrc6-jgq8) |
| `follow-redirects` | high | `>=1.16.0 <1.16.1` | `1.16.1` | [GHSA-8r9p-f939-6h3c / CVE-2026-111755](https://github.com/advisories/GHSA-8r9p-f939-6h3c) |
| `follow-redirects` | high | `>=1.16.0 <=1.16.1` | `1.16.2` | [GHSA-mrwp-f3q8-3g9p / CVE-2026-116689](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p) |
| `form-data` | high | `>=4.0.0 <4.0.6` | `4.0.6` | [GHSA-hmw2-7cc7-3qxx / CVE-2026-12143](https://github.com/advisories/GHSA-hmw2-7cc7-3qxx) |
| `js-yaml` | moderate | `>=4.0.0 <=4.1.1` | `4.2.0` | [GHSA-h67p-54hq-rp68 / CVE-2026-53550](https://github.com/advisories/GHSA-h67p-54hq-rp68) |
| `js-yaml` | high | `>=4.0.0 <4.3.0` | `4.3.0` | [GHSA-52cp-r559-cp3m / CVE-2026-59869](https://github.com/advisories/GHSA-52cp-r559-cp3m) |
| `js-yaml` | high | `>=4.0.0 <4.3.1` | `4.3.1` | [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj) |
| `js-yaml` | high | `>=4.0.0 <4.3.2` | `4.3.2` | [GHSA-2883-xcg3-v3hh / CVE-2026-84375](https://github.com/advisories/GHSA-2883-xcg3-v3hh) |
| `minimatch` | moderate | `>=7.0.0 <11.0.1` | `11.0.1` | [GHSA-g3hv-75wg-m249 / CVE-2026-118764](https://github.com/advisories/GHSA-g3hv-75wg-m249) |
| `protobufjs` | high | `<=7.6.0` | `7.6.1` | [GHSA-wcpc-wj8m-hjx6 / CVE-2026-48712](https://github.com/advisories/GHSA-wcpc-wj8m-hjx6) |
| `protobufjs` | moderate | `<=7.6.2` | `7.6.3` | [GHSA-f38q-mgvj-vph7 / CVE-2026-54269](https://github.com/advisories/GHSA-f38q-mgvj-vph7) |
| `protobufjs` | moderate | `>=7.5.0 <=7.6.4` | `7.6.5` | [GHSA-j3f2-48v5-ccww / CVE-2026-59877](https://github.com/advisories/GHSA-j3f2-48v5-ccww) |
| `shell-quote` | critical | `>=1.1.0 <=1.8.3` | `1.8.4` | [GHSA-w7jw-789q-3m8p / CVE-2026-9277](https://github.com/advisories/GHSA-w7jw-789q-3m8p) |
| `shell-quote` | high | `<=1.8.4` | `1.9.0` | [GHSA-395f-4hp3-45gv / CVE-2026-13311](https://github.com/advisories/GHSA-395f-4hp3-45gv) |
| `socket.io-parser` | high | `>=4.0.0 <4.2.7` | `4.2.7` | [GHSA-2m8v-j782-fhvr / CVE-2026-69185](https://github.com/advisories/GHSA-2m8v-j782-fhvr) |
| `websocket-driver` | moderate | `<0.7.5` | `0.7.5` | [GHSA-mp7j-qc5w-4988 / CVE-2026-54490](https://github.com/advisories/GHSA-mp7j-qc5w-4988) |
| `websocket-driver` | critical | `<0.7.5` | `0.7.5` | [GHSA-xv26-6w52-cph6 / CVE-2026-54466](https://github.com/advisories/GHSA-xv26-6w52-cph6) |
| `ws` | moderate | `>=8.0.0 <8.20.1` | `8.20.1` | [GHSA-58qx-3vcg-4xpx / CVE-2026-45736](https://github.com/advisories/GHSA-58qx-3vcg-4xpx) |
| `ws` | high | `>=8.0.0 <8.21.0` | `8.21.0` | [GHSA-96hv-2xvq-fx4p / CVE-2026-48779](https://github.com/advisories/GHSA-96hv-2xvq-fx4p) |
| `ws` | high | `>=7.0.0 <7.5.11` | `7.5.11` | [GHSA-96hv-2xvq-fx4p / CVE-2026-48779](https://github.com/advisories/GHSA-96hv-2xvq-fx4p) |
| `zod` | high | `<4.6.6` | `4.6.6` | [GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) |

## Resolved lockfile version changes

| Package or nested lockfile path | Before | After |
| --- | --- | --- |
| `@babel/code-frame` | `7.29.0` | `7.29.7` |
| `@babel/core` | `7.29.0` | `7.29.13` |
| `@babel/helper-compilation-targets` | `7.29.7` | `7.29.13` |
| `@babel/helper-module-transforms` | `7.28.6` | `7.29.14` |
| `@babel/helpers` | `7.29.2` | `7.29.15` |
| `@babel/template/node_modules/@babel/code-frame` | `7.29.7` | — |
| `@babel/traverse/node_modules/@babel/code-frame` | `7.29.7` | — |
| `@expo/fingerprint/node_modules/minimatch` | `10.2.6` | `11.0.1` |
| `@grpc/grpc-js` | `1.9.15` | `1.13.6` |
| `@js-sdsl/ordered-map` | — | `4.4.2` |
| `@protobufjs/eventemitter` | `1.1.0` | `1.1.1` |
| `@protobufjs/fetch` | `1.1.0` | `1.1.1` |
| `@protobufjs/inquire` | `1.1.1` | — |
| `@typescript-eslint/eslint-plugin` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/parser` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/project-service` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/scope-manager` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/tsconfig-utils` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/type-utils` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/types` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/typescript-estree` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/typescript-estree/node_modules/brace-expansion` | `5.0.6` | `5.1.0` |
| `@typescript-eslint/typescript-estree/node_modules/minimatch` | `10.2.5` | `11.0.9` |
| `@typescript-eslint/typescript-estree/node_modules/semver` | `7.8.0` | `7.8.6` |
| `@typescript-eslint/utils` | `8.59.3` | `8.74.0` |
| `@typescript-eslint/visitor-keys` | `8.59.3` | `8.74.0` |
| `@xmldom/xmldom` | `0.8.13` | `0.8.15` |
| `axios` | `1.16.1` | `1.21.1` |
| `brace-expansion` | `1.1.14` | `1.1.22` |
| `engine.io-client` | `6.6.4` | `6.6.8` |
| `engine.io-client/node_modules/ws` | `8.18.3` | `8.21.3` |
| `follow-redirects` | `1.16.0` | `1.16.3` |
| `form-data` | `4.0.5` | `4.0.6` |
| `hasown` | `2.0.3` | `2.0.4` |
| `js-yaml` | `4.1.1` | `4.3.2` |
| `protobufjs` | `7.5.8` | `7.6.6` |
| `shell-quote` | `1.8.3` | `1.12.0` |
| `socket.io-parser` | `4.2.6` | `4.2.7` |
| `websocket-driver` | `0.7.4` | `0.8.0` |
| `websocket-extensions` | `0.1.4` | `0.2.0` |
| `ws` | `7.5.10` | `7.5.14` |
| `zod` | `3.25.76` | `4.6.7` |
