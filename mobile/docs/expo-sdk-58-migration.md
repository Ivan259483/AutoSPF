# AutoSPF mobile migration to Expo SDK 58

November 25, 2026. The installed iPhone Expo Go client expects SDK 58. The prior project's SDK 57 manifest caused Expo Go to reject it before JavaScript could start. AutoSPF now installs stable Expo 58.0.26, and its LAN manifests advertise SDK 58.0.0. The server returned complete development bundles for iOS and Android. **Physical-device launch and feature testing are unverified.**

## Validation

| Check | SDK 57 baseline | SDK 58 result |
| --- | --- | --- |
| Expo, Router | 57.0.34, 57.0.32 | 58.0.26, 58.0.32 |
| React / React Native | 19.2.3 / 0.86.3 | 19.3.0 / 0.88.1 |
| Expo Doctor | 21/21 | 20/20, all checks offered for this configuration passed |
| Expo install check / TypeScript | Passed / passed | Passed / passed |
| Full / production-only npm audit | 3 high / 3 high | 0 / 0. JSON audit also returned zero |
| npm dependency tree | Clean in prior audit | Full tree and npm ls expo passed |
| Lint | 108 errors, 100 warnings | 108 errors, 100 warnings |
| All mobile test files | 192 passed, 3 failed | Same 192 passed and same 3 failed. All 11 named test scripts passed |
| iOS production Hermes export | 7,606,341 bytes, 50 assets in prior audit | 7,943,033 bytes, 50 assets |
| Android production Hermes export | 7,839,820 bytes, 54 assets in prior audit | 7,996,634 bytes, 54 assets |
| Expo Go development bundles | Both HTTP 200 in prior audit | Both HTTP 200 with lazy loading disabled. iOS 15,938,398 bytes and Android 16,052,537 bytes |
| Native generation | Both projects generated in prior audit | Both regenerated in a temporary copy with Expo prebuild --no-install |

The three existing failures concern the reset-password error slot, the tracker's source-level resolver assertion, and the expected type for a review-required vehicle. The SDK 57 tests, lint, TypeScript, full npm audit and Expo checks were rerun before migration. Baseline production-only audit and bundle sizes above are from the preserved [SDK 57 audit](./dependency-security-audit-2026-11-25.md).

## Compatibility and security

- The project uses Continuous Native Generation and has no maintained ios or android directory. SDK 58 prebuild produced the scene-based iOS project and preserved the custom Metro LAN injection in the DEBUG branch of AppDelegate. The release branch loads the embedded bundle. The build profiles still select an Android preview APK, Android production AAB and internal or store iOS distribution.
- Node 26.13.0 meets the SDK 58 tool requirement. npm 11.20.0 resolved and installed the lockfile with lifecycle scripts skipped. Expo's stable dependency recommendations selected the versions below. Native build requirements include iOS 16.4+, Xcode 26.4+, Android min SDK 24, compile SDK 37 and target SDK 36. Generated Gradle wrapper version is 9.4.1. [SDK 58 reference](https://docs.expo.dev/versions/v58.0.0/) [Release notes](https://expo.dev/changelog/sdk-58)
- Expo install initially encountered the old Router and optional Expo UI peer in the SDK 57 lock tree. The SDK 58 versions recommended by Expo were resolved together in a temporary lockfile copy, followed by a clean npm ci and another expo install --fix. Removed the duplicate production declaration of React types and kept the SDK-matched development declaration. No forced peer resolution or prerelease upgrade was used. [Upgrade guide](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/) [Official upgrade skill](https://github.com/expo/skills/tree/main/plugins/expo/skills/expo-upgrade)
- React Native's strict types required instance refs for text input and scrolling, optional FlatList header/footer values, and handling an initially unknown app state. The auth backdrop now takes the Expo Image source type. The notification row uses ReanimatedSwipeable and its imperative methods. The AR WebViews specify their extension props generic, and the AR status bar uses the supported light-content prop. Changes are confined to the existing components and screens listed below.
- Expo's Metro configuration (58.0.23), Babel preset (58.0.26), React Compiler (1.0.0) and Hermes defaults were used. The source scan found no direct backend vehicle helper, React Navigation native package, or React Native internal imports. Both complete bundles resolved the existing mobile routes and local vehicle code. The explicit static web output and foreground notification handler carry forward. The project only has an example env file locally and retains its EXPO_PUBLIC configuration. SDK 58 chooses development or production env files from the CLI command.
- Router 58.0.32 removes the affected query-string and decode-uri-component packages from the installed tree. Both the full and production-only audits are clean. Axios 1.21.1, shell-quote 1.12.0 and websocket-driver 0.8.0 are retained. Fingerprint 0.21.10 still requests minimatch 10.x, so its scoped 11.0.1 override remains necessary. Both native fingerprints generated. Firestore still requests the vulnerable gRPC 1.9.x range and retains its scoped 1.13.6 override. Firebase util, protobufjs and unrs-resolver remain unapproved. [Decoder advisory](https://github.com/advisories/GHSA-qr28-fpjm-wq7f)
- The package and bundle checks cover module compatibility. Login, OTP, session restoration, vehicle CRUD, booking, payments, receipts, AI/AR, notifications and live tracking still require device and test-account verification. Android remote push and iOS Face ID require a native build. OAuth flows that depend on the app's private redirect scheme also need a native build. Expo Go cannot validate the application's signing or provisioning. Local native generation succeeded. APK, AAB and IPA compilation, signing and installation are unverified. [SDK 58 notifications](https://docs.expo.dev/versions/v58.0.0/sdk/notifications/) [Local authentication](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/)

## Run on the iPhone

The verified Expo Go server used port 8082 because another Metro session was already listening on 8081. Scan the new server's QR code from the same Wi-Fi. To restart it after stopping the current session:

```sh
cd ~/Desktop/AutoSPF/mobile
npx expo start --go --clear --lan --port 8082
```

To reproduce the clean-install and validation results, run each command separately to see the existing lint and test failures:

```sh
cd ~/Desktop/AutoSPF/mobile
npm ci --ignore-scripts
npm ls expo
npx expo install --check
npx expo-doctor@latest
npx tsc --noEmit
npm run lint
node --experimental-strip-types --test tests/*.test.mjs tests/*.test.ts
npm audit
npm audit --omit=dev
npm audit --json
export_dir=$(mktemp -d)
npx expo export --platform ios --output-dir "$export_dir/ios"
npx expo export --platform android --output-dir "$export_dir/android"
```

## Files and dependencies

The migration changes the mobile manifest, lockfile and 14 source files, and adds this report. The earlier audit report and its security fixes were preserved. App and EAS configuration, application identifiers, permissions, version, URL scheme, and signing settings have no migration diff.

Source files changed relative to the pre-migration tree:

- `src/app/(auth)/login.tsx`
- `src/app/(customer)/track.tsx`
- `src/app/(screens)/change-password.tsx`
- `src/app/(screens)/notifications.tsx`
- `src/app/(screens)/payments.tsx`
- `src/app/(screens)/waiver.tsx`
- `src/components/ChatOverlay.tsx`
- `src/components/auth/AuthInput.tsx`
- `src/components/auth/AuthLayout.tsx`
- `src/components/auth/AuthOtpInput.tsx`
- `src/components/booking/AddVehicleModal.tsx`
- `src/context/NotificationsContext.tsx`
- `src/features/ai-scan/components/ARRepairViewer.tsx`
- `src/features/ai-scan/components/ModelViewerARCard.tsx`

| Direct dependency | Before | After |
| --- | --- | --- |
| @types/react | 19.2.18 | 19.3.1 |
| eslint-config-expo | 57.0.2 | 58.0.4 |
| expo | 57.0.34 | 58.0.26 |
| expo-auth-session | 57.0.17 | 58.0.19 |
| expo-blur | 57.0.3 | 58.0.6 |
| expo-constants | 57.0.25 | 58.0.16 |
| expo-crypto | 57.0.4 | 58.0.8 |
| expo-device | 57.0.2 | 58.0.5 |
| expo-file-system | 57.0.7 | 58.0.14 |
| expo-font | 57.0.4 | 58.0.12 |
| expo-glass-effect | 57.0.5 | 58.0.5 |
| expo-haptics | 57.0.3 | 58.0.8 |
| expo-image | 57.0.5 | 58.0.18 |
| expo-image-manipulator | 57.0.23 | 58.0.16 |
| expo-image-picker | 57.0.22 | 58.0.10 |
| expo-linear-gradient | 57.0.2 | 58.0.4 |
| expo-linking | 57.0.14 | 58.0.17 |
| expo-local-authentication | 57.0.3 | 58.0.3 |
| expo-notifications | 57.0.26 | 58.1.9 |
| expo-print | 57.0.2 | 58.0.9 |
| expo-router | 57.0.32 | 58.0.32 |
| expo-secure-store | 57.0.4 | 58.0.3 |
| expo-sharing | 57.0.27 | 58.0.23 |
| expo-splash-screen | 57.0.12 | 58.0.14 |
| expo-status-bar | 57.0.1 | 58.0.5 |
| expo-symbols | 57.0.3 | 58.0.5 |
| expo-system-ui | 57.0.4 | 58.0.7 |
| expo-video | 57.0.5 | 58.0.14 |
| expo-web-browser | 57.0.3 | 58.1.0 |
| react | 19.2.3 | 19.3.0 |
| react-dom | 19.2.3 | 19.3.0 |
| react-native | 0.86.3 | 0.88.1 |
| react-native-gesture-handler | 2.32.0 | 3.3.0 |
| react-native-keyboard-controller | 1.21.9 | 1.22.7 |
| react-native-reanimated | 4.5.1 | 4.7.1 |
| react-native-safe-area-context | 5.7.0 | 5.11.1 |
| react-native-screens | 4.26.2 | 4.30.1 |
| react-native-svg | 15.15.4 | 15.16.0 |
| react-native-web | 0.21.2 | 0.21.4 |
| react-native-webview | 13.16.1 | 14.0.1 |
| react-native-worklets | 0.10.1 | 0.13.0 |
