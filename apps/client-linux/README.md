# DeepSeek Harness Linux desktop client

English | [中文](README.zh.md)

A thin Electron window for a DeepSeek Harness server running elsewhere with
`dsh --profile web`. The client renders that server's own web UI; it bundles no Harness code,
no model credentials, and no token injection.

## Install

```sh
sudo dpkg -i dsh-client-linux_<version>_amd64.deb
sudo apt-get install -f   # only if dpkg reports missing libraries
```

The package installs `/opt/dsh-client/` (Electron runtime plus this app),
`/usr/bin/dsh-client`, the desktop entry, and the 512x512 icon. Linux desktop
runtimes are expected: GTK 3, NSS, X11 XCB, XScreenSaver, and ALSA.

## First run

Launch "DeepSeek Harness" from the application menu or run `dsh-client`.

The client asks for the server address, for example `http://100.64.0.5:3080`.
Enter the origin of the server (an `http://` or `https://` address; any path is
dropped), then choose **Connect**. The address is saved in

```
${XDG_CONFIG_HOME:-~/.config}/dsh-client/remote-server.json
```

and reused on every later launch. The same file stores the last window size.

Sign in with the password the `dsh --profile web` server asks for. The server
owns sessions, models, and credentials.

## Switching servers

Use **File > Server…** to type a different address; the prompt is prefilled with
the current one. **File > Reload** reloads the rendered UI and **File > Quit**
closes the client. Launching the client a second time focuses the running window
instead of starting another one.

`window.open` and `target="_blank"` links open in the system browser.

## Security

Each window runs with `contextIsolation: true`, `sandbox: true`,
`nodeIntegration: false`, and no preload script. The launcher passes
`--no-sandbox` because this package does not ship a setuid `chrome-sandbox`
helper.

## Build

```sh
node apps/client-linux/scripts/build-deb.mjs
# or: .tools\pnpm.cmd --filter @deepseek-ai/dsh-client-linux build:deb
```

The script downloads the official Electron Linux x64 zip for the version pinned
by `apps/desktop/package.json` into `apps/client-linux/.cache/`, verifies it
against Electron's published `SHASUMS256.txt` (falling back to the digest
recorded beside the cache when GitHub is unreachable), and writes
`releases/<version>/dsh-client-linux_<version>_amd64.deb`.

`--refresh` discards the cached zip and downloads it again; `--version <x.y.z>`
overrides the version taken from this package's `package.json`.

The Debian archives are assembled in-process with
`apps/server/scripts/lib/deb-format.mjs`, so a Linux host, `dpkg-deb`, and a
host `tar` are not required to build.

## Icon

`packaging/icon.png` is a byte-for-byte copy of the repository's official
512x512 DeepSeek Harness icon at `apps/web/public/icon-512.png`.
