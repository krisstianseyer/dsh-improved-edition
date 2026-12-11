# DSH Server packaging

English | [中文](README.zh.md)

Debian and Windows packaging for the headless `dsh --profile web` server: the browser GUI, remote password sign-in, and listeners on the addresses the install detects.

This package owns two release artifacts, both written to `releases/<version>/` at the repository root:

| Artifact | Command |
|---|---|
| `dsh-server_<version>_amd64.deb` | `node scripts/build-deb.mjs` (`pnpm run build:deb` inside `apps/server`) |
| `dsh-server-<version>-x64.msi` | `node scripts/build-msi.mjs` (`pnpm run build:msi` inside `apps/server`) |

`<version>` is `apps/server/package.json`'s `version`, so the release stays `1.1.0` here; `DSH_SERVER_VERSION` or `--version` overrides it for a rebuild.

## Prerequisites

Build the application artifacts the packaging copies; packaging never compiles TypeScript:

```sh
pnpm run build:artifacts   # apps/cli/lib and the workspace lib/ output
pnpm run build:web         # apps/web/dist, the built frontend the web profile serves
```

The Debian package is assembled entirely with Node (`ar`, `tar`, and `gzip` are written by `scripts/lib/deb-format.mjs`), so `dpkg-deb` is not required on the build host.
On Windows the build verifies the finished `.deb` through WSL when an Ubuntu distribution exists (`wsl -d Ubuntu -e dpkg-deb -I <file>`); without WSL the build reports that verification was skipped and still writes the artifact.
On Linux the build uses the host `dpkg-deb -I` when it is installed.

The MSI needs a .NET SDK (`dotnet --version`) and installs the WiX v4 dotnet tool once (`dotnet tool install --global wix --version 4.0.6`) when `~/.dotnet/tools/wix` is absent.
WiX restores the `WixToolset.Util.wixext` extension from NuGet on first use, so the first MSI build needs network access.

Both builds download from `nodejs.org` and reuse the verified archives in `apps/server/.cache/`.
The Node release is pinned by `scripts/primary-runtime/lock.json` (`24.22.3`), and its SHA-256 comes from the official `SHASUMS256.txt` for that release.

## What each artifact bundles

- `opt/dsh/node/bin/node` (`Program Files\DSH Server\node\node.exe`): the official Node 24 x64 runtime, verified against `SHASUMS256.txt`.
- `opt/dsh/app` (`app`): a production `pnpm deploy` of `@deepseek-ai/dsh` plus the workspace packages that only appear as peer imports, with `.d.ts`, source maps, and application READMEs pruned.
- `opt/dsh/bin/dsh` (`bin\dsh.cmd`): the launcher that runs the deployed `lib/bin.js` with the bundled interpreter.
- `opt/dsh/libexec/detect-listen.mjs` (`libexec\init-env.mjs`): the tested listener-detection and environment-writing helpers.
- Debian: the systemd unit, the `/usr/bin/dsh` wrapper, and `/etc/dsh/dsh.env`.
- MSI: the WinSW service wrapper (`DSHServer.exe`), its `DSHServer.xml`, and the `bin\open-web.cmd` Start Menu shortcut.

## Debian package

```sh
sudo dpkg -i releases/1.1.0/dsh-server_1.1.0_amd64.deb
```

`postinst` creates the `dsh` system user and group, creates `/var/lib/dsh` owned by that user, fills `/etc/dsh/dsh.env` on first install, then enables and starts `dsh-web.service`.
When it generates the password it prints the Web UI URL and that password once to stdout.
Remove with `sudo apt remove dsh-server`, which stops and disables the unit but keeps configuration and state; `sudo apt purge dsh-server` also deletes `/etc/dsh`, `/var/lib/dsh`, and the `dsh` user.

Service and configuration:

```sh
systemctl status dsh-web
journalctl -u dsh-web -f
sudoedit /etc/dsh/dsh.env
sudo systemctl restart dsh-web
```

The unit runs `/opt/dsh/bin/dsh --profile web --no-open $DSH_LISTEN $DSH_EXTRA_ARGS` as the `dsh` user with `DSH_HOME`, `DSH_SERVER_PASSWORD`, `DSH_LISTEN`, and `DSH_EXTRA_ARGS` from `/etc/dsh/dsh.env` (mode `0600`, root-owned).
The primary listener is the web profile's default `127.0.0.1:3080`, so a local reverse proxy or `tailscale serve` can forward to it.

## Windows MSI

```bat
msiexec /i releases\1.1.0\dsh-server-1.1.0-x64.msi
```

The MSI installs to `C:\Program Files\DSH Server`, registers the `DSHServer` service through WinSW, opens `C:\ProgramData\DSH\dsh.env` (created by the installer), and adds a `DSH Server Web UI` Start Menu shortcut.
A deferred environment write is not used: the installer runs an immediate `init-env.mjs` action right after `InstallFiles`, because a deferred action would need its formatted paths marshalled through `CustomActionData` for no gain.
The action keeps an existing password, so repair and upgrade never rotate it.
Uninstall through Apps & Features; `C:\ProgramData\DSH` is intentionally left in place.

```bat
sc query DSHServer
sc stop DSHServer
sc start DSHServer
notepad C:\ProgramData\DSH\dsh.env
```

A Node process cannot host the Service Control Manager protocol itself, so `DSHServer.exe` is the pinned [WinSW](https://github.com/winsw/winsw) wrapper (`packaging/msi/winsw.lock.json` records its SHA-256); it launches `cmd.exe /d /s /c dsh.cmd`, which reads the environment file and runs the bundled `node.exe`.
Stopping the service terminates that process tree, so in-flight sessions may not flush; the service restarts on failure.

## Detected listeners

The installers run the same tested parser (`scripts/lib/listeners.mjs`) through the bundled Node:

- Debian `postinst`: every IPv4 address from `tailscale ip -4`, then the source address of `ip -4 route get 1.1.1.1`, capped at four listeners, and written as `DSH_LISTEN=--listen <ip>:3080 ...`.
- Windows installer: the non-internal IPv4 addresses of the host interfaces, in the same `DSH_LISTEN` form.

Loopback, `0.0.0.0`, and link-local `169.254/16` addresses are never added.
When nothing is detected, `DSH_LISTEN` stays empty and only the default loopback listener serves.
Edit `DSH_LISTEN` to add or remove addresses and restart the service; for example `DSH_LISTEN=--listen 100.64.0.10:3080 --listen 192.168.1.20:3080`.

## Password

The Debian `postinst` generates a 24-character password with `openssl rand -base64 18` (falling back to the bundled Node when `openssl` is missing) the first time `/etc/dsh/dsh.env` has no password, prints it once, and stores it as `DSH_SERVER_PASSWORD`.
The Windows installer generates 18 random bytes with the bundled Node.

Rotate either deployment the same way: replace `DSH_SERVER_PASSWORD` in the environment file, then `sudo systemctl restart dsh-web` (`sc stop DSHServer && sc start DSHServer` on Windows).
The file is the only copy; there is no recovery view in the GUI. If it is lost, set a new value and restart.

## Remote access

A non-loopback listener serves plain HTTP and startup warns about it, so keep the LAN leg on a trusted network and terminate TLS at a proxy.
For Tailscale, keep the default loopback listener and publish it:

```sh
tailscale serve --bg 3080
tailscale serve status
```

`tailscale serve` terminates TLS on the tailnet name (`https://<machine>.<tailnet>.ts.net/`) and forwards to `127.0.0.1:3080`.
The Host/Origin fence still checks the authority the browser used, so add the tailnet name before restarting the service:

```sh
# /etc/dsh/dsh.env
DSH_EXTRA_ARGS=--trusted-host <machine>.<tailnet>.ts.net --public-url https://<machine>.<tailnet>.ts.net/
```

Firewall ports: `3080/tcp` on every address `DSH_LISTEN` binds for direct LAN or tailnet access (Tailscale's own interface is normally already permitted by the tailnet policy); for the `tailscale serve` deployment only loopback is exposed and the tailnet's HTTPS port is handled by Tailscale, so `3080/tcp` does not need to be opened.
On Windows, allow `DSHServer` on the private profile or open the same port explicitly.

## Design notes and blockers

- **Cross-building the Debian package on Windows**: `pnpm deploy` installs dependencies for the build host, so a `.deb` built on Windows carries Windows-only optional native packages (for example `sherpa-onnx-win-x64` and node-pty's ConPTY files) instead of their Linux counterparts. The package installs and starts, but tools that need a Linux native dependency are unavailable until the artifact is built on Linux, where the same script produces the Linux closure. Build release `.deb` files on Linux for production.
- **The MSI is unsigned**: signing needs the desktop release certificate, which this pipeline does not read; SmartScreen shows an unknown publisher prompt.
- **The MSI requires elevation**: the package is `perMachine` because it installs a LocalSystem service and writes `C:\ProgramData\DSH`.
- **Verification is partial**: the Debian package is verified with `dpkg-deb -I` (WSL or native); the MSI is verified by an administrative install (`msiexec /a ... TARGETDIR=... DSH_SKIP_ENV_INIT=1`) that proves the payload extracts, not that the service starts. Installing the service for real needs an elevated shell.
- **Native SQLite**: the packaged sessions use the Node runtime's built-in modules; the deployed closure is not trimmed further than type and map files.

## Tests

The pure helpers, not the slow package builds, have unit tests:

```sh
pnpm exec vitest run apps/server/tests
```
