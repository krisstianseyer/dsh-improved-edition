# DeepSeek Harness Android 客户端

[English](README.md) | 中文

面向远程 DeepSeek Harness 服务端的轻量 Android 客户端：一个带服务端地址界面的单 Activity WebView 包装应用。应用渲染服务端的 Web GUI；它自身不包含任何 agent 逻辑。

## 要求

- DeepSeek Harness 服务端已在运行，且手机可以访问（例如 `http://100.64.0.5:3080`）。LAN 部署以纯 HTTP 提供服务；应用允许明文流量。
- Android 8.0（API 26）或更高版本。

## 安装 APK

首选方式是使用 USB，主机上需安装 platform-tools：

```sh
adb install -r dsh-client-android-<version>-debug.apk
```

没有数据线时，把 APK 复制到手机（云盘、文件管理器或本地 HTTP 共享），从文件管理器打开它，并在 Android 询问时允许该文件管理器使用“安装未知应用”。APK 使用调试签名，因此 Android 会显示常见的侧载确认；无需涉及 Play Store。

## 首次运行

1. 启动 **DeepSeek Harness**。
2. 地址界面会询问服务端 URL。输入包含 scheme 和端口的完整 URL，例如 `http://100.64.0.5:3080`，然后点按 **Connect**。当服务端启用 token 认证时，粘贴 `dsh web` 打印的确切 URL；只填主机 URL 会渲染出“dsh web authentication required”。只接受 `http://` 和 `https://` 地址。
3. 服务端的 Web UI 会在 WebView 中全屏加载，并启用 JavaScript、DOM storage、cookie 和文件访问。

该地址存储在 `SharedPreferences` 中，因此之后的启动会直接进入服务端 UI。

## 使用客户端

- **Change server**：操作栏的溢出菜单。它会清除已保存的地址、cookie、缓存和浏览历史，然后再次显示地址界面。
- **Back button**：在 WebView 历史中后退；位于第一页时退出应用。
- **External links**：指向其他主机的链接在系统浏览器中打开，非 HTTP scheme 则交给 Android 处理。指向已配置服务端主机的链接保留在 WebView 内。

## 构建

项目使用 Gradle wrapper（Gradle 8.11.1），搭配 Android Gradle Plugin 8.7.3 和 JDK 17。

```sh
cd apps/client-android
# The SDK lives in .android-sdk (gitignored); local.properties points at it.
./gradlew assembleDebug
```

调试 APK 出现在 `app/build/outputs/apk/debug/app-debug.apk`。仓库把发布副本保存在 `releases/<version>/dsh-client-android-<version>-debug.apk`，其中 `<version>` 与根 `package.json` 的版本一致。

### 从零开始配置 SDK

随附的 SDK 位于 `.android-sdk/`（已 gitignore），只包含构建所需的内容。在 Windows PowerShell 中，从 `apps/client-android` 执行：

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
