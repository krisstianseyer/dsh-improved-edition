/** Self-contained sign-in document of the server-password provider. */

/** Languages the sign-in document carries; other preferences fall back to English. */
export type LoginLanguage = 'en' | 'zh'

/** Refusal the form reports above its controls. */
export type LoginFailure = 'invalid' | 'rate-limited' | 'unreadable'

interface LoginCopy {
  readonly documentLanguage: string
  readonly title: string
  readonly description: string
  readonly passwordLabel: string
  readonly submit: string
  readonly errors: Readonly<Record<LoginFailure, string>>
}

const COPY: Readonly<Record<LoginLanguage, LoginCopy>> = {
  en: {
    documentLanguage: 'en',
    title: 'Sign in',
    description: 'Enter the server password to continue.',
    passwordLabel: 'Password',
    submit: 'Sign in',
    errors: {
      invalid: 'Incorrect password. Try again.',
      'rate-limited': 'Too many failed attempts. Try again later.',
      unreadable: 'The sign-in request was too large.',
    },
  },
  zh: {
    documentLanguage: 'zh-Hans',
    title: '登录',
    description: '请输入服务器密码以继续。',
    passwordLabel: '密码',
    submit: '登录',
    errors: {
      invalid: '密码错误，请重试。',
      'rate-limited': '尝试次数过多，请稍后再试。',
      unreadable: '登录请求过大。',
    },
  },
}

const PAGE_STYLE = [
  ':root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Helvetica Neue",Arial,sans-serif',
  ';-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;background:light-dark(#fafafa,#171717);color:light-dark(#222,#eee)}',
  'body{margin:0;min-height:100dvh}',
  '.page{display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:100dvh;padding:24px 16px}',
  '.card{display:flex;flex-direction:column;gap:12px;box-sizing:border-box;width:100%;max-width:360px;padding:24px;',
  'border:.5px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:12px;background:light-dark(#fff,#232324)}',
  'h1{margin:0;font-size:20px;line-height:1.3;font-weight:500}',
  'p{margin:0;font-size:14px;line-height:1.5;overflow-wrap:anywhere}',
  '.realm{color:color-mix(in srgb,currentColor 72%,transparent)}',
  '.error{font-size:13px;color:light-dark(#ec1313,#f25a5a)}',
  '.error:empty{display:none}',
  'form{display:flex;flex-direction:column;gap:12px;min-width:0}',
  'label{font-size:14px;line-height:1.5}',
  'input,button{box-sizing:border-box;width:100%;min-height:44px;padding:8px 12px;font:inherit;font-size:14px;line-height:1.5;border-radius:8px}',
  'input{color:inherit;background:light-dark(#fafafa,#1b1b1c);border:.5px solid color-mix(in srgb,currentColor 16%,transparent);outline:none}',
  'input:focus{border-color:light-dark(#4176e6,#7aaaff)}',
  'button{cursor:pointer;font-weight:500;color:light-dark(#fff,#222);background:light-dark(#222,#eee);border:0}',
  'button:focus-visible,input:focus-visible{outline:2px solid currentColor;outline-offset:2px}',
  '@media(hover:hover){button:hover{background:light-dark(#3c3c3d,#d4d4d4)}}',
].join('')

/** Options accepted by {@link renderLoginPage}. */
export interface LoginPageOptions {
  /** Application name shown under the localized title. */
  readonly realmLabel: string
  /** Language derived from the request's Accept-Language header. */
  readonly language: LoginLanguage
  /** Refusal to report above the controls; omitted on a first visit. */
  readonly failure?: LoginFailure | undefined
}

/**
 * Choose the sign-in document language from an Accept-Language header.
 * @param acceptLanguage - raw Accept-Language header value, or undefined when absent.
 * @returns `zh` when the preferred tag is Chinese, otherwise `en`.
 */
export function loginLanguage(acceptLanguage: string | undefined): LoginLanguage {
  return acceptLanguage?.trim().toLowerCase().startsWith('zh') === true ? 'zh' : 'en'
}

/**
 * Escape text for an HTML element body or attribute value.
 * @param value - untrusted text such as the configured realm label.
 * @returns the same text with markup characters replaced by entities.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Render the complete sign-in document served on `GET /login`.
 * The document carries its own styles and posts the form back to this path,
 * so it never loads the Client bundle or a third-party resource.
 * @param options - localized copy inputs, application name, and the refusal to show.
 * @returns a complete HTML document for the sign-in form.
 */
export function renderLoginPage(options: LoginPageOptions): string {
  const copy = COPY[options.language]
  const failure = options.failure === undefined ? '' : copy.errors[options.failure]
  const title = `${copy.title} · ${options.realmLabel}`
  return `<!doctype html>
<html lang="${copy.documentLanguage}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${PAGE_STYLE}</style></head><body><main class="page"><section class="card" aria-labelledby="title"><h1 id="title">${copy.title}</h1><p class="realm">${escapeHtml(options.realmLabel)}</p><p id="error" class="error" role="alert">${failure}</p><form id="password-form" action="./login" method="post" enctype="application/x-www-form-urlencoded"><label for="password">${copy.passwordLabel}</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus><button type="submit">${copy.submit}</button></form><p class="realm">${copy.description}</p></section></main></body></html>`
}
