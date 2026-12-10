/**
 * Thin desktop client for a remote DeepSeek Harness server.
 *
 * The window renders the server's own web UI, so this app holds no DSH code: it remembers the
 * server origin and the last window size in `$XDG_CONFIG_HOME/dsh-client/remote-server.json`,
 * and falls back to an address prompt when that file has no usable origin.
 */

import { app, BrowserWindow, Menu, shell } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Reserved host the chooser navigates to in order to hand the typed address to the main process.
 * The navigation is cancelled before it leaves the window, so the host never resolves.
 */
const CONNECT_HOST = 'dsh-client.invalid'

/** Size of the address prompt. */
const CHOOSER_SIZE = { width: 540, height: 340 }

/** Size of the server window when no size was saved yet. */
const DEFAULT_SIZE = { width: 1280, height: 800 }

let config = {}
let mainWindow = null
const chooserWindows = new WeakSet()

/** @returns Path of the JSON file holding the server origin and window size. */
function configPath() {
  const base = process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config')
  return join(base, 'dsh-client', 'remote-server.json')
}

/** @returns The remembered settings, or an empty object on first run or unreadable content. */
function readConfig() {
  const path = configPath()
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    // First run: the settings file does not exist yet.
    return {}
  }
  try {
    const parsed = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch (error) {
    console.warn(`dsh-client: ignoring unreadable settings at ${path}:`, error)
    return {}
  }
}

/** Persist the in-memory settings atomically, reporting a failed write instead of crashing. */
function saveConfig() {
  const path = configPath()
  try {
    mkdirSync(dirname(path), { recursive: true })
    const temporary = `${path}.tmp`
    writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`)
    renameSync(temporary, path)
  } catch (error) {
    // The window keeps working without persisted state; the user sees the failure here.
    console.error('dsh-client: could not save settings:', error)
  }
}

/**
 * Normalize a typed address to its `http(s)` origin.
 * @param input - Text typed into the chooser.
 * @returns The origin, or `undefined` when the text is not a plain http(s) URL.
 */
function parseOrigin(input) {
  if (typeof input !== 'string') return undefined
  let url
  try {
    url = new URL(input.trim())
  } catch {
    // Not an absolute URL, so there is no origin to load.
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (url.username !== '' || url.password !== '') return undefined
  return url.origin
}

/**
 * @param url - Candidate URL.
 * @returns The parsed URL when it is the chooser hand-off, otherwise `undefined`.
 */
function connectRequest(url) {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === CONNECT_HOST ? parsed : undefined
  } catch {
    // A relative or malformed URL never carries the hand-off.
    return undefined
  }
}

/** @param url - Candidate URL. @returns Whether the URL is a web address for the system browser. */
function isWebUrl(url) {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    // A relative or malformed URL cannot be opened externally.
    return false
  }
}

/** @param value - Raw text for the chooser document. @returns HTML-escaped text. */
function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Self-contained address prompt. It reports the typed address by navigating to the reserved
 * `CONNECT_HOST`, which the window cancels and handles in the main process.
 * @param options - Prompt content.
 * @param options.origin - Address shown in the field.
 * @param options.error - Message shown above the button.
 * @returns A `data:` URL for the prompt.
 */
function chooserDocument({ origin, error }) {
  const hint = 'http://100.64.0.5:3080'
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Connect to DeepSeek Harness</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0; display: grid; place-items: center; height: 100vh; background: Canvas; color: CanvasText; }
  main { width: min(88vw, 420px); }
  h1 { font-size: 1.15rem; margin: 0 0 0.35rem; }
  p { margin: 0 0 1rem; color: GrayText; font-size: 0.85rem; line-height: 1.45; }
  label { display: block; font-size: 0.8rem; font-weight: 600; margin-bottom: 0.35rem; }
  input { width: 100%; box-sizing: border-box; padding: 0.55rem 0.65rem; font: inherit; color: inherit; background: Field; border: 1px solid GrayText; border-radius: 6px; }
  input:focus { outline: 2px solid #4f7cff; outline-offset: 1px; }
  .error { color: #d94a3d; font-size: 0.8rem; margin: 0.5rem 0 0; }
  button { margin-top: 1rem; width: 100%; padding: 0.55rem; font: inherit; font-weight: 600; color: #fff; background: #4f7cff; border: 0; border-radius: 6px; cursor: pointer; }
  button:hover { background: #3f6ae8; }
</style>
</head>
<body>
<main>
  <h1>DeepSeek Harness</h1>
  <p>Enter the address of the server running <code>dsh --profile web</code>, for example ${escapeHtml(hint)}.</p>
  <form id="chooser">
    <label for="address">Server address</label>
    <input id="address" name="address" type="text" value="${escapeHtml(origin)}" placeholder="${escapeHtml(hint)}" spellcheck="false" autofocus>
    ${error === undefined ? '' : `<p class="error">${escapeHtml(error)}</p>`}
    <button type="submit">Connect</button>
  </form>
</main>
<script>
  document.getElementById('chooser').addEventListener('submit', event => {
    event.preventDefault()
    const address = document.getElementById('address').value.trim()
    location.assign('https://${CONNECT_HOST}/connect?origin=' + encodeURIComponent(address))
  })
</script>
</body>
</html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/**
 * Show the address prompt in a window.
 * @param win - Window that should host the prompt.
 * @param options - Prompt state.
 * @param options.origin - Address shown in the field; defaults to the remembered origin.
 * @param options.error - Validation message to display.
 */
function showChooser(win, options = {}) {
  chooserWindows.add(win)
  const [width, height] = win.getContentSize()
  if (width !== CHOOSER_SIZE.width || height !== CHOOSER_SIZE.height) {
    win.setContentSize(CHOOSER_SIZE.width, CHOOSER_SIZE.height)
  }
  const origin = options.origin ?? (typeof config.origin === 'string' ? config.origin : '')
  void win.loadURL(chooserDocument({ origin, error: options.error }))
}

/**
 * Save the handed-off address and load the server UI, or repeat the prompt with an error.
 * @param win - Window that received the hand-off.
 * @param url - Hand-off URL carrying the typed address in `origin`.
 */
function connect(win, url) {
  const typed = connectRequest(url)?.searchParams.get('origin') ?? ''
  const origin = parseOrigin(typed)
  if (origin === undefined) {
    showChooser(win, { origin: typed, error: 'Enter an http:// or https:// address, such as http://100.64.0.5:3080.' })
    return
  }
  config = { ...config, origin }
  saveConfig()
  if (chooserWindows.delete(win)) {
    const size = config.window ?? DEFAULT_SIZE
    win.setContentSize(size.width, size.height)
  }
  void win.loadURL(origin)
}

/** Save the window size into the settings file. @param win - Window being closed. */
function saveWindowSize(win) {
  if (win.isDestroyed()) return
  const { width, height } = win.getBounds()
  config = { ...config, window: { width, height } }
  saveConfig()
}

/** Route popups to the system browser and observe the chooser hand-off. @param win - Window to configure. */
function watchNavigation(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (connectRequest(url) !== undefined) connect(win, url)
    else if (isWebUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (connectRequest(url) === undefined) return
    event.preventDefault()
    connect(win, url)
  })
}

/** @returns The window rendering the remembered server, or the address prompt on first run. */
function createWindow() {
  const saved = config.window
  const win = new BrowserWindow({
    width: saved?.width ?? DEFAULT_SIZE.width,
    height: saved?.height ?? DEFAULT_SIZE.height,
    title: 'DeepSeek Harness',
    backgroundColor: '#16181d',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  watchNavigation(win)
  win.on('close', () => saveWindowSize(win))
  win.on('closed', () => {
    mainWindow = null
  })
  if (parseOrigin(config.origin) === undefined) showChooser(win)
  else void win.loadURL(config.origin)
  return win
}

/** @returns The application menu offering server switching, reload, and quit. */
function buildMenu() {
  return Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Server…',
          click: () => {
            if (mainWindow !== null) showChooser(mainWindow)
          },
        },
        { label: 'Reload', role: 'reload' },
        { type: 'separator' },
        { label: 'Quit', role: 'quit' },
      ],
    },
    { role: 'editMenu' },
  ])
}

/** Reveal and focus the single running window. */
function focusExistingWindow() {
  const win = mainWindow
  if (win === null) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', focusExistingWindow)
  app.on('window-all-closed', () => {
    app.quit()
  })
  void app.whenReady().then(() => {
    config = readConfig()
    mainWindow = createWindow()
    Menu.setApplicationMenu(buildMenu())
  })
}
