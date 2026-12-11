# DeepSeek Harness Linux 桌面客户端

[English](README.md) | 中文

一个轻薄的 Electron 窗口，用于连接在别处通过 `dsh --profile web` 运行的 DeepSeek Harness 服务端。客户端渲染该服务端自己的 Web UI；它不包含任何 Harness 代码、任何模型凭据，也不进行 token 注入。

## 安装

```sh
sudo dpkg -i dsh-client-linux_<version>_amd64.deb
sudo apt-get install -f   # only if dpkg reports missing libraries
```

软件包安装 `/opt/dsh-client/`（Electron 运行时加本应用）、`/usr/bin/dsh-client`、桌面入口以及 512x512 图标。需要 Linux 桌面运行时：GTK 3、NSS、X11 XCB、XScreenSaver 和 ALSA。

## 首次运行

从应用菜单启动“DeepSeek Harness”，或运行 `dsh-client`。

客户端会询问服务端地址，例如 `http://100.64.0.5:3080`。输入服务端的 origin（`http://` 或 `https://` 地址；任何路径都会被丢弃），然后选择 **Connect**。该地址保存在

```
${XDG_CONFIG_HOME:-~/.config}/dsh-client/remote-server.json
```

并在之后每次启动时复用。同一个文件还会保存上次的窗口大小。

使用 `dsh --profile web` 服务端要求的密码登录。会话、模型和凭据都由服务端持有。

## 切换服务端

使用 **File > Server…** 输入另一个地址；提示框会预填当前地址。**File > Reload** 会重新加载已渲染的 UI，**File > Quit** 会关闭客户端。再次启动客户端会聚焦已在运行的窗口，而不是再开一个。

`window.open` 和 `target="_blank"` 链接会在系统浏览器中打开。

## 安全性

每个窗口都以 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false` 运行，且不加载 preload 脚本。启动器会传入 `--no-sandbox`，因为本包不附带 setuid 的 `chrome-sandbox` 辅助程序。

## 构建

```sh
node apps/client-linux/scripts/build-deb.mjs
# or: .tools\pnpm.cmd --filter @deepseek-ai/dsh-client-linux build:deb
```

该脚本会把由 `apps/desktop/package.json` 固定版本对应的官方 Electron Linux x64 zip 下载到 `apps/client-linux/.cache/`，对照 Electron 发布的 `SHASUMS256.txt` 进行校验（GitHub 不可达时回退到缓存旁记录的摘要），并写出 `releases/<version>/dsh-client-linux_<version>_amd64.deb`。

`--refresh` 会丢弃缓存的 zip 并重新下载；`--version <x.y.z>` 会覆盖取自本包 `package.json` 的版本。

Debian 归档在进程内用 `apps/server/scripts/lib/deb-format.mjs` 组装，因此构建不需要 Linux 主机、`dpkg-deb` 或主机 `tar`。

## 图标

`packaging/icon.png` 是仓库中位于 `apps/web/public/icon-512.png` 的官方 512x512 DeepSeek Harness 图标的逐字节副本。
