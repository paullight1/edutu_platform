# iOS simulator setup — 2 November 2026

## Completed

- Installed Apple's arm64 iOS 26.5 simulator runtime (23F77) with Xcode 26.5.
- Created and booted `iPhone 17 Pro`, UDID `19CBD728-2EAA-4B46-B852-462F7A9E15DB`.
- Updated CocoaPods' native dependency records from the previous Expo 56 setup to the installed Expo 57 / React Native 0.86.3 packages. CocoaPods installed 158 pods successfully.
- Fixed the app's Swift integration with the installed Objective-C calling pods: public headers are exposed through `Edutu-Bridging-Header.h`, and invalid Swift module imports were removed from `AppDelegate.swift`.
- Built the arm64 Debug simulator app successfully with `xcodebuild`, two compile jobs and signing disabled for the simulator. A subsequent `git diff --check` passed.
- Installed `com.tegm.edutuios` on the simulator and verified its installed application container.

## Runtime verification

After the owner unlocked the Mac, Edutu was launched, connected to Metro and visually verified on the simulator. Onboarding renders and its controls are visible. Evidence: `output/ios/edutu-ios-simulator.png`.

The initial unsigned build displayed a SecureStore missing-entitlement warning. Simulator entitlements must be embedded in the executable's `__TEXT,__entitlements` section; applying device entitlements to the host code signature is insufficient and prevented launch. The final simulator launcher was relinked using the original Xcode launcher command and compiled app dylib, with the app's own application identifier, keychain group and existing native entitlements embedded. Its local ad-hoc signature passed `codesign --verify --deep --strict`, the app was reinstalled and launched, and the SecureStore startup warning no longer appeared.

For future native builds, use Expo's normal simulator signing flow rather than forcing `CODE_SIGNING_ALLOWED=NO`. Physical-device signing and authenticated learner flows were not tested during this launch task.

Metro remains available at `http://127.0.0.1:8081`. The app can be connected through the development-client URL after unlock:

```text
edutu://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081
```

Built app:

```text
/Users/MAC/Library/Developer/Xcode/DerivedData/EdutuSimulator/Build/Products/Debug-iphonesimulator/Edutu.app
```

Build log: `/tmp/edutu-ios-build.log` (`BUILD SUCCEEDED`).

## Storage cleanup

Removed regenerable npm, inactive Gradle, SwiftPM, Homebrew, pip, uv and browser disk caches; old Xcode module caches; an inactive LabX Rust `src-tauri/target` build folder; setup temporary downloads; and duplicate CocoaPods download caches after installation. Source, lockfiles, credentials, personal downloads, canonical release folders and installed SDKs were retained.

Completed-build compiler index/module caches, intermediate object files and redundant dependency build products were removed to leave simulator working space. The complete built app and installed app were retained. Future native builds will regenerate these caches; JavaScript reloads use Metro.

No store submission or publication was performed.
