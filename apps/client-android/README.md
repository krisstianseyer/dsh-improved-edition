# DeepSeek Harness Android client

English | [中文](README.zh.md)

Thin Android client for a remote DeepSeek Harness server: a single-activity WebView wrapper with a
server-address screen. The app renders the server's Web GUI; it contains no agent logic of its own.

## Requirements

- The DeepSeek Harness server is already running and reachable from the phone (for example
  `http://100.64.0.5:3080`). LAN deployments serve plain HTTP; the app allows cleartext traffic.
- Android 8.0 (API 26) or newer.

## Install the APK

Preferred, over USB with platform-tools installed on the host:

```sh
adb install -r dsh-client-android-<version>-debug.apk
```

Without a cable, copy the APK to the phone (cloud drive, file manager, or a local HTTP share), open
it from the file manager, and allow "Install unknown apps" for that file manager when Android asks.
The APK is debug-signed, so Android shows the usual sideload confirmation; no Play Store
involvement is needed.

## First run

1. Launch **DeepSeek Harness**.
2. The address screen asks for the server URL. Enter the full URL including scheme and port, for
   example `http://100.64.0.5:3080`, then tap **Connect**.
   Paste the exact URL printed by `dsh web` when the server enforces token authentication; a bare
   host URL then renders "dsh web authentication required".
   Only `http://` and `https://` addresses are accepted.
3. The server's Web UI loads full screen in a WebView with JavaScript, DOM storage, cookies, and
   file access enabled.

The address is stored in `SharedPreferences`, so later launches go straight to the server UI.

## Using the client

- **Change server**: overflow menu of the action bar. It clears the saved address, cookies, cache,
  and browsing history, then shows the address screen again.
- **Back button**: navigates the WebView history; at the first page it exits the app.
- **External links**: links that point to another host open in the system browser, and non-HTTP
  schemes are left to Android. Links on the configured server host stay inside the WebView.

## Building

The project uses a Gradle wrapper (Gradle 8.11.1) with Android Gradle Plugin 8.7.3 and JDK 17.

```sh
cd apps/client-android
# The SDK lives in .android-sdk (gitignored); local.properties points at it.
./gradlew assembleDebug
```

The debug APK appears at `app/build/outputs/apk/debug/app-debug.apk`. The repository keeps the
published copy under `releases/<version>/dsh-client-android-<version>-debug.apk`, where `<version>`
matches the root `package.json` version.

### SDK setup from scratch

The bundled SDK lives in `.android-sdk/` (gitignored) and contains only what the build needs. On
Windows PowerShell, from `apps/client-android`:

```powershell
# 1. Download commandlinetools-win-17093898_latest.zip from
#    https://dl.google.com/android/repository/ and unzip it into .android-sdk,
#    then move .android-sdk/cmdline-tools/* into .android-sdk/cmdline-tools/latest/.
# 2. Install the minimum packages. This command-line tools release (24.0) replaced
#    `sdkmanager <package>` with the Android CLI, which takes one package per call:
.android-sdk/cmdline-tools/latest/bin/android.exe --sdk=.android-sdk sdk install "platform-tools"
.android-sdk/cmdline-tools/latest/bin/android.exe --sdk=.android-sdk sdk install "platforms;android-34"
.android-sdk/cmdline-tools/latest/bin/android.exe --sdk=.android-sdk sdk install "build-tools;34.0.0"
# 3. This tools release accepts the SDK licenses implicitly; older releases need
#    `echo y | sdkmanager.bat --sdk_root=.android-sdk --licenses` instead.
# 4. Write local.properties with sdk.dir pointing at the .android-sdk directory.
```
