# DSH 服务端打包

[English](README.md) | 中文

用于无头 `dsh --profile web` 服务端的 Debian 与 Windows 打包：浏览器 GUI、远程密码登录，以及在安装程序检测到的地址上提供监听。

本包负责两个发布产物，二者都写入仓库根目录下的 `releases/<version>/`：

| 产物 | 命令 |
|---|---|
| `dsh-server_<version>_amd64.deb` | `node scripts/build-deb.mjs`（在 `apps/server` 内为 `pnpm run build:deb`） |
| `dsh-server-<version>-x64.msi` | `node scripts/build-msi.mjs`（在 `apps/server` 内为 `pnpm run build:msi`） |

`<version>` 就是 `apps/server/package.json` 的 `version`，因此这里的发布版本仍为 `1.1.0`；重新构建时可以用 `DSH_SERVER_VERSION` 或 `--version` 覆盖。

## 前置要求

先构建打包过程要复制的应用产物；打包本身从不编译 TypeScript：

```sh
pnpm run build:artifacts   # apps/cli/lib and the workspace lib/ output
pnpm run build:web         # apps/web/dist, the built frontend the web profile serves
```

Debian 软件包完全用 Node 组装（`ar`、`tar` 和 `gzip` 由 `scripts/lib/deb-format.mjs` 写出），因此构建主机上不需要 `dpkg-deb`。在 Windows 上，当存在 Ubuntu 发行版时，构建会通过 WSL 校验生成的 `.deb`（`wsl -d Ubuntu -e dpkg-deb -I <file>`）；没有 WSL 时，构建会报告校验已跳过，并且仍然写出产物。在 Linux 上，如果主机已安装 `dpkg-deb -I`，构建会使用它。

MSI 需要 .NET SDK（`dotnet --version`），并在 `~/.dotnet/tools/wix` 不存在时一次性安装 WiX v4 dotnet 工具（`dotnet tool install --global wix --version 4.0.6`）。WiX 在首次使用时从 NuGet 还原 `WixToolset.Util.wixext` 扩展，因此首次构建 MSI 需要网络访问。

两个构建都会从 `nodejs.org` 下载，并复用 `apps/server/.cache/` 中已校验的归档。Node 版本由 `scripts/primary-runtime/lock.json` 固定（`24.22.3`），其 SHA-256 来自该版本的官方 `SHASUMS256.txt`。

## 每个产物包含的内容

- `opt/dsh/node/bin/node`（`Program Files\DSH Server\node\node.exe`）：官方 Node 24 x64 运行时，已对照 `SHASUMS256.txt` 校验。
- `opt/dsh/app`（`app`）：`@deepseek-ai/dsh` 的生产 `pnpm deploy` 结果，以及仅以 peer 导入形式出现的工作区包，其中已剔除 `.d.ts`、source map 和应用 README。
- `opt/dsh/bin/dsh`（`bin\dsh.cmd`）：使用随附解释器运行已部署 `lib/bin.js` 的启动器。
- `opt/dsh/libexec/detect-listen.mjs`（`libexec\init-env.mjs`）：经过测试的监听地址检测与环境写入辅助模块。
- Debian：systemd 单元、`/usr/bin/dsh` 包装脚本和 `/etc/dsh/dsh.env`。
- MSI：WinSW 服务包装程序（`DSHServer.exe`）、它的 `DSHServer.xml`，以及 `bin\open-web.cmd` 开始菜单快捷方式。

## Debian 软件包

```sh
sudo dpkg -i releases/1.1.0/dsh-server_1.1.0_amd64.deb
```

`postinst` 创建 `dsh` 系统用户和组，创建由该用户拥有的 `/var/lib/dsh`，在首次安装时填充 `/etc/dsh/dsh.env`，然后启用并启动 `dsh-web.service`。生成密码时，它会向 stdout 打印一次 Web UI URL 和该密码。用 `sudo apt remove dsh-server` 卸载，这会停止并禁用该单元，但保留配置与状态；`sudo apt purge dsh-server` 还会删除 `/etc/dsh`、`/var/lib/dsh` 和 `dsh` 用户。

服务与配置：

```sh
systemctl status dsh-web
journalctl -u dsh-web -f
sudoedit /etc/dsh/dsh.env
sudo systemctl restart dsh-web
```

该单元以 `dsh` 用户运行 `/opt/dsh/bin/dsh --profile web --no-open $DSH_LISTEN $DSH_EXTRA_ARGS`，并从 `/etc/dsh/dsh.env`（模式 `0600`，属主为 root）读取 `DSH_HOME`、`DSH_SERVER_PASSWORD`、`DSH_LISTEN` 和 `DSH_EXTRA_ARGS`。主监听地址是 web profile 的默认值 `127.0.0.1:3080`，因此本地反向代理或 `tailscale serve` 可以转发到它。

## Windows MSI

```bat
msiexec /i releases\1.1.0\dsh-server-1.1.0-x64.msi
```

MSI 安装到 `C:\Program Files\DSH Server`，通过 WinSW 注册 `DSHServer` 服务，打开 `C:\ProgramData\DSH\dsh.env`（由安装程序创建），并添加一个 `DSH Server Web UI` 开始菜单快捷方式。这里不使用延迟执行的环境写入：安装程序在 `InstallFiles` 之后立即运行一个 `init-env.mjs` 动作，因为延迟动作需要通过 `CustomActionData` 编组其格式化路径，却换不来任何好处。该动作会保留已有密码，因此修复和升级都不会轮换它。通过“应用和功能”卸载；`C:\ProgramData\DSH` 会被有意保留。

```bat
sc query DSHServer
sc stop DSHServer
sc start DSHServer
notepad C:\ProgramData\DSH\dsh.env
```

Node 进程本身无法承载 Service Control Manager 协议，因此 `DSHServer.exe` 是固定版本的 [WinSW](https://github.com/winsw/winsw) 包装程序（`packaging/msi/winsw.lock.json` 记录了它的 SHA-256）；它启动 `cmd.exe /d /s /c dsh.cmd`，后者读取环境文件并运行随附的 `node.exe`。停止服务会终止该进程树，因此进行中的会话可能无法完成刷写；服务在失败后会重启。

## 检测到的监听地址

安装程序通过随附的 Node 运行同一个经过测试的解析器（`scripts/lib/listeners.mjs`）：

- Debian `postinst`：来自 `tailscale ip -4` 的每个 IPv4 地址，然后是 `ip -4 route get 1.1.1.1` 的源地址，最多四个监听地址，写入形式为 `DSH_LISTEN=--listen <ip>:3080 ...`。
- Windows 安装程序：主机接口的非内部 IPv4 地址，同为 `DSH_LISTEN` 形式。

回环地址、`0.0.0.0` 和链路本地 `169.254/16` 地址永远不会被添加。未检测到任何地址时，`DSH_LISTEN` 保持为空，只有默认的回环监听器提供服务。要增删地址，请编辑 `DSH_LISTEN` 并重启服务；例如 `DSH_LISTEN=--listen 100.64.0.10:3080 --listen 192.168.1.20:3080`。

## 密码

首次 `/etc/dsh/dsh.env` 中没有密码时，Debian 的 `postinst` 用 `openssl rand -base64 18` 生成 24 字符密码（缺少 `openssl` 时回退到随附的 Node），打印一次，并以 `DSH_SERVER_PASSWORD` 存储。Windows 安装程序用随附的 Node 生成 18 个随机字节。

两种部署的轮换方式相同：替换环境文件中的 `DSH_SERVER_PASSWORD`，然后执行 `sudo systemctl restart dsh-web`（Windows 上为 `sc stop DSHServer && sc start DSHServer`）。该文件是唯一副本；GUI 中没有找回视图。如果丢失，请设置新值并重启。

## 远程访问

非回环监听地址以纯 HTTP 提供服务，启动时会对此发出警告，因此请把 LAN 这一段放在可信网络上，并在代理处终止 TLS。对 Tailscale，保留默认的回环监听地址并发布它：

```sh
tailscale serve --bg 3080
tailscale serve status
```

`tailscale serve` 在 tailnet 名称（`https://<machine>.<tailnet>.ts.net/`）上终止 TLS，并转发到 `127.0.0.1:3080`。Host/Origin 校验仍然检查浏览器使用的 authority，因此在重启服务之前要先加入 tailnet 名称：

```sh
# /etc/dsh/dsh.env
DSH_EXTRA_ARGS=--trusted-host <machine>.<tailnet>.ts.net --public-url https://<machine>.<tailnet>.ts.net/
```

防火墙端口：对直接通过 LAN 或 tailnet 访问的每一个 `DSH_LISTEN` 绑定地址，都要放行 `3080/tcp`（Tailscale 自己的接口通常已由 tailnet 策略放行）；对于 `tailscale serve` 部署，只暴露回环地址，tailnet 的 HTTPS 端口由 Tailscale 处理，因此不需要开放 `3080/tcp`。在 Windows 上，请在专用配置文件上允许 `DSHServer`，或显式开放同一端口。

## 设计说明与阻塞项

- **在 Windows 上交叉构建 Debian 软件包**：`pnpm deploy` 会为构建主机安装依赖，因此在 Windows 上构建的 `.deb` 携带的是仅限 Windows 的可选原生包（例如 `sherpa-onnx-win-x64` 和 node-pty 的 ConPTY 文件），而不是它们对应的 Linux 版本。软件包可以安装并启动，但需要 Linux 原生依赖的工具不可用，直到在 Linux 上构建该产物——同一个脚本在 Linux 上会生成 Linux 闭包。生产环境的 `.deb` 发布文件请在 Linux 上构建。
- **MSI 未签名**：签名需要桌面发布证书，而本流水线不读取它；SmartScreen 会显示未知发布者提示。
- **MSI 需要提升权限**：该包是 `perMachine`，因为它安装 LocalSystem 服务并写入 `C:\ProgramData\DSH`。
- **校验是部分的**：Debian 软件包用 `dpkg-deb -I` 校验（WSL 或原生）；MSI 通过管理式安装（`msiexec /a ... TARGETDIR=... DSH_SKIP_ENV_INIT=1`）校验，这只能证明负载可以解包，不能证明服务能够启动。真正安装服务需要提升权限的 shell。
- **原生 SQLite**：打包的会话使用 Node 运行时内置模块；部署闭包除类型和映射文件外没有进一步裁剪。

## 测试

有单元测试的是纯辅助函数，而不是缓慢的软件包构建：

```sh
pnpm exec vitest run apps/server/tests
```
