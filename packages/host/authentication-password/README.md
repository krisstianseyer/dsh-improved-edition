---
description: "Shared server-password sign-in through a scrypt digest, a signed browser Cookie, and its own anonymous form."
kind: "package-reference"
---

# @deepseek-ai/dsh-host-authentication-password

English | [中文](README.zh.md)

## Summary

A server-password authentication provider for browser and API callers. Activation reads one environment variable, hashes it with scrypt, and drops the plaintext; a signed Cookie named `dsh-server-password` then carries each success. Anonymous routes serve a self-contained sign-in form, accept the submission, and clear the Cookie on sign-out. An entry navigation without that Cookie and without a token or QR parameter is redirected to the form instead of showing the 401 page. The provider joins the existing ConnectionAuthentication registry, so launch-token and QR pairing keep working beside it.

## Table of Contents

- [Use this package](#use-this-package)
- [Sign-in flow and failures](#sign-in-flow-and-failures)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount this function plugin beside Connection, Credentials, and WebServer. It injects `connection`, `connection.authentication`, and `credentials`, and its Web contribution waits for `webServer`, so the provider also verifies Cookies in compositions without an HTTP listener. The package's runtime entry exports `name`, `inject`, `Config`, and `apply`.

| Field | Default | Meaning |
|---|---|---|
| `passwordVariable` | `'DSH_SERVER_PASSWORD'` | Environment variable holding the plaintext password; absent or empty keeps this provider disabled |
| `cookieMaxAgeDays` | `30` | Absolute browser Cookie lifetime in days |
| `realmLabel` | `'DeepSeek Harness'` | Application name shown by the sign-in document |

```yaml
- name: '@deepseek-ai/dsh-host-authentication-password'
  config:
    passwordVariable: DSH_SERVER_PASSWORD
    cookieMaxAgeDays: 30
```

Activation reads the variable once. An absent or empty value logs one line and registers nothing, so Token, QR pairing, and any other provider keep deciding access exactly as before. Otherwise the plugin derives a 64-byte scrypt key from a random 16-byte salt with N=16384, r=8, and p=1, keeps only that digest in memory, and never logs or re-reads the password. Changing the environment value takes a plugin reload; Cookies already issued stay valid until they expire because the signing key is persisted.

The Cookie signing key is the `host-authentication-password/browser-session` grant record in Credentials, created on first activation and reused afterwards. The Cookie value is `v1.<payload>.<signature>`: the payload carries the request `Host`, issue time, and expiry time, and the signature is HMAC-SHA256 over `dsh-server-password|host|issued|expires`. Verification checks the signature in constant time, then the Host, then the issue and expiry window, so a Cookie issued for one authority is refused on another port of the same browser and expires without renewal.

Every signed-in browser authenticates to one Peer owned by this plugin, created at activation with the owner principal. The Peer serves both page and API requests and lives as long as the plugin, so unloading the plugin ends its live connections together with its routes, middleware, and failure records.

## Sign-in flow and failures

`GET /login` answers a self-contained HTML document: inline CSS with a neutral system font stack, one password field with `autocomplete="current-password"`, one submit button, and copy in English or Chinese chosen from `Accept-Language`. The document loads no Client bundle and no third-party resource, and its form posts `application/x-www-form-urlencoded` back to `./login`.

`POST /login` reads the body up to 4 KiB and compares it against the stored digest in constant time. A correct password sets `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Max-Age` from the configuration, adds `Secure` when the accepting socket serves TLS, and answers `303` to `./`. A wrong password re-renders the form with an error line and status 401. A body over the limit answers 413, and a refused attempt past the address's budget answers 429.

Failed attempts are counted per remote address in memory: ten failures inside ten minutes exhaust the address, and a successful sign-in clears it. Each failure also adds a small setback — 25 ms per consecutive failure, capped at 100 ms — before the refusal is answered. Neither the password nor any Cookie value is ever logged.

`GET /logout` clears the Cookie and answers `303` to `./login`.

A `webserver/request` listener replaces the entry page's refusal with the form: a `GET` or `HEAD` for `/` or `/index.html` that carries no valid password Cookie, no `token` or `login` query parameter, and that no registered provider admits answers `303` with `Location: ./login`. Delegating runs the same admission the page itself would meet, so a browser already signed in through the launch token or QR pairing keeps the application, and a refused source or a failed verification keeps its own answer. API paths, assets, other pathnames, and other methods reach their route owners unchanged, and a disabled provider does not install the listener at all.

The Cookie helpers are deliberately self-contained. The Token plugin's browser-session implementation is internal to its package and binds a different Cookie format and record scope, so this package persists its own signing-key record and implements the same HMAC pattern rather than importing that implementation.

## Further Exploration

- [Connection](../../client/connection/README.md) — ConnectionAuthentication registration, Peers, and request-source policy.
- [WebServer](../webserver/README.md) — named routes, request middleware, and listener protocol.
- [Credentials](../../credentials/credentials/README.md) — persistent signing-key records.
- [Token authentication](../authentication-token/README.md) — the default launch-token exchange that keeps working beside this provider.

<a id="model-experience"></a>
## Dev Note

Non-authoritative working notes, not a contract.

- The limiter's failure count, window, and setback are constants in `login-limiter.ts`; a deployment that needs different thresholds needs a code change.
- Cookie signing uses one key per credential record; rotating the record invalidates every browser at once rather than one at a time.

## Model Experience

None, as the plugin authenticates HTTP callers and contributes no model input.

#### KV Cache effect

None; authentication does not modify model requests.

## Known Limitations and Deferred Work

- **One shared identity** — every signed-in browser authenticates to the same plugin-owned owner Peer. There is no per-user identity, no per-device revocation list, and no way to tell two signed-in browsers apart in a log or an audit trail.
- **The plaintext lives in the Host environment** — the plugin keeps only the scrypt digest in memory, but any process that can read the Host environment can read `passwordVariable`, and a changed value applies only after a reload.
- **Issued Cookies outlive a password change** — the signing key persists, and verification never re-reads the password, so a Cookie stays valid for its configured lifetime after the environment value changes. Rotate by replacing the credential record as well.
- **The failure counter is process-local and per address** — a restart clears it, and behind a reverse proxy every client shares the proxy's address, so ten failures by one client block all of them.
- **The redirect covers the entry document only** — a deployment that mounts the application at a path prefix, or that serves a different entry document, keeps its route owner's handling and shows that owner's refusal instead.
- **Plain HTTP transports the password and the Cookie without encryption** — listener TLS is what decides the Cookie's `Secure` attribute; a TLS-terminating proxy in front of a plain listener does not.
- **The sign-in document ships English and Chinese copy only** — every other `Accept-Language` preference reads the English text.
