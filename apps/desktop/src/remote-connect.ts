/** Local workspace chooser: opens a local Host or points the shell at a DSH server. */

import { app, BrowserWindow, protocol, shell } from 'electron'
import { normalizeRemoteUrl } from './remote-server.ts'

/** Custom scheme the chooser page navigates to for each choice. */
export const REMOTE_CONNECT_SCHEME = 'dsh-connect'

/** One choice made on the chooser page. */
export type ConnectIntent =
  | { readonly kind: 'local' }
  | { readonly kind: 'remote'; readonly url: string }
  | { readonly kind: 'cancel' }

/**
 * Register the chooser scheme before Electron is ready.
 * Must run at module load: privileged schemes cannot be added after `ready`.
 */
export function registerRemoteConnectScheme(): void {
  protocol.registerSchemesAsPrivileged([{
    scheme: REMOTE_CONNECT_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  }])
}

/**
 * Parse a `dsh-connect:` navigation into the choice it expresses.
 * @param raw - the navigated URL.
 * @returns the parsed intent.
 * @throws when the URL names no known choice or a remote URL is unusable.
 */
export function parseConnectIntent(raw: string): ConnectIntent {
  const url = new URL(raw)
  if (url.protocol !== `${REMOTE_CONNECT_SCHEME}:`) throw new Error(`unexpected scheme ${url.protocol}`)
  // A standard scheme reads `dsh-connect://local` as host `local`; a trailing
  // action segment is tolerated for `dsh-connect://choice/remote`.
  const action = url.hostname === '' ? url.pathname.replace(/^\/+/u, '') : url.hostname
  if (action === 'local' || action === 'cancel') return { kind: action }
  if (action === 'remote') {
    const value = url.searchParams.get('url') ?? ''
    return { kind: 'remote', url: normalizeRemoteUrl(value) }
  }
  throw new Error(`unknown chooser action ${JSON.stringify(action)}`)
}

/**
 * Build the chooser document.
 * @returns a self-contained HTML page with the local and remote cards.
 */
export function connectPageHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>DeepSeek Harness Enhanced Edition</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: Verdana, "Segoe UI", system-ui, sans-serif; background: Canvas; color: CanvasText; }
  main { max-width: 420px; margin: 0 auto; padding: 48px 24px; display: flex; flex-direction: column; gap: 16px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p { margin: 0; font-size: 13px; color: color-mix(in srgb, CanvasText 70%, transparent); }
  button { font: inherit; font-size: 14px; padding: 10px 14px; border-radius: 8px; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: color-mix(in srgb, CanvasText 6%, Canvas); color: inherit; cursor: pointer; }
  button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
  input { font: inherit; font-size: 14px; padding: 10px 12px; border-radius: 8px; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); background: Canvas; color: inherit; width: 100%; box-sizing: border-box; }
  section { display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 12px; border: 1px solid color-mix(in srgb, CanvasText 15%, transparent); }
  .error { color: #dc2626; font-size: 12px; min-height: 16px; }
</style>
</head>
<body>
<main>
  <h1>Where should this workspace run?</h1>
  <p>Choose the computer you are on, or sign in to a DeepSeek Harness Enhanced Edition server over Tailscale or your network.</p>
  <section>
    <button class="primary" id="local">Use this computer</button>
  </section>
  <section>
    <input id="address" placeholder="http://100.64.0.5:3080" autocomplete="off" spellcheck="false">
    <button id="remote">Connect to a server</button>
    <div class="error" id="error"></div>
  </section>
  <button id="cancel">Cancel</button>
</main>
<script>
  const error = document.getElementById('error')
  document.getElementById('local').addEventListener('click', () => { location.href = 'dsh-connect://local' })
  document.getElementById('cancel').addEventListener('click', () => { location.href = 'dsh-connect://cancel' })
  document.getElementById('remote').addEventListener('click', () => {
    error.textContent = ''
    const value = document.getElementById('address').value.trim()
    if (value === '') { error.textContent = 'Enter the server address.'; return }
    location.href = 'dsh-connect://remote?url=' + encodeURIComponent(value)
  })
  document.getElementById('address').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') document.getElementById('remote').click()
  })
</script>
</body>
</html>`
}

/**
 * Open the chooser window.
 * @param onChoice - called once with the parsed choice; the caller closes the window.
 * @returns the created window.
 */
export function openConnectWindow(onChoice: (intent: ConnectIntent) => void): BrowserWindow {
  const window = new BrowserWindow({
    width: 560,
    height: 620,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    title: 'DeepSeek Harness Enhanced Edition',
    backgroundColor: '#ffffff',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (['http:', 'https:'].includes(new URL(url).protocol)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // The chooser page navigates to the privileged scheme instead of using a preload:
  // one navigation carries the chosen mode and needs no IPC bridge.
  const handle = (event: Electron.Event, url: string): void => {
    if (!url.startsWith(`${REMOTE_CONNECT_SCHEME}:`)) return
    event.preventDefault()
    try {
      onChoice(parseConnectIntent(url))
    } catch (error) {
      window.webContents.executeJavaScript(
        `document.getElementById('error').textContent = ${JSON.stringify(error instanceof Error ? error.message : String(error))}`,
      ).catch(() => undefined)
    }
  }
  window.webContents.on('will-navigate', handle)
  window.webContents.on('will-redirect', handle)
  void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(connectPageHtml())}`)
  window.once('ready-to-show', () => { window.show() })
  return window
}

/**
 * Open a window on a remote DSH server.
 * @param url - normalized origin of the server.
 * @returns the created window.
 */
export function openRemoteWindow(url: string): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 520,
    minHeight: 600,
    show: false,
    title: 'DeepSeek Harness Enhanced Edition',
    backgroundColor: '#0f1115',
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { height: 42, color: '#0f1115', symbolColor: '#f9fafb' },
    } : process.platform === 'darwin' ? {
      titleBarStyle: 'hiddenInset' as const,
      trafficLightPosition: { x: 16, y: 18 },
    } : {}),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (['http:', 'https:'].includes(new URL(target).protocol)) void shell.openExternal(target)
    return { action: 'deny' }
  })
  void window.loadURL(url)
  window.once('ready-to-show', () => { window.show() })
  app.on('activate', () => {
    if (!window.isDestroyed()) window.show()
  })
  return window
}
