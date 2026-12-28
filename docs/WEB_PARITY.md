# Blasto Bots web integration

Desktop loads the configured self-hosted workspace. There is no hosted default URL. The deployed version of [blastoinc/bots](https://github.com/blastoinc/bots) supplies the web UI, authentication, permissions and APIs. This document describes the expected contract. Verify it against the deployed web revision before release.

## Navigation

The web workspace is one page at `/`. It holds the chats, groups, Shared Spaces, bot settings and workspace settings. Every other page address returns 404, so Desktop never opens one.

| Shortcut | Deep link | Destination |
| --- | --- | --- |
| Cmd/Ctrl+1 | `blasto-bots://home`, `blasto-bots://bots` | The workspace at `/` |
| Cmd/Ctrl+, | `blasto-bots://settings` | Local preferences |

The View menu and tray list workspace home. Use Cmd on macOS and Ctrl elsewhere.

The app also accepts bot, room, approval and remote links with a single ID as described in the README. The web workspace has no address for one item, so these links and native approval notifications bring the workspace forward for review. They load it only when it is not open yet, so the open chat and its draft stay.

`popOut(id)`, `focusRemote(id)` and a same-origin popup at `/remote/id` still open a separate window for a workspace that has that page. The current web workspace does not.

The tray shows active bots and pending approvals only when `/api/state` reports them. The current web workspace sends neither, so the tray shows no counts.

## Start

Desktop shows its window at once, with the header and an outline of the workspace. The outline is part of the app, so it needs no server, account or network. It follows the saved language and theme. Then Desktop reads the shared accounts and the encrypted session, and loads the workspace. Without a saved account it shows sign-in. Links and Preferences opened during this time wait until the accounts are read. Recovery mode skips the outline.

While the outline loads, Desktop opens one connection to the saved workspace. It sends no request until the page loads. Desktop does not connect early without a workspace or in recovery mode.

The app switcher list and the update check wait until the workspace page has loaded, or ten seconds if it does not load.

## Help

The native Help menu, deep links and workspace bridge target the main window. The web app can detect `window.blastoDesktop.platform === 'desktop'` and call either method without arguments.

| Shortcut | Deep link | Bridge method | Workspace hash |
| --- | --- | --- | --- |
| F1 | `blasto-bots://help/docs` | `openHelpDocs()` | `#help/docs` |
| Cmd/Ctrl+Shift+H | `blasto-bots://help/assistant` | `openHelpAssistant()` | `#help/assistant` |

Handle the hash on initial load and on `hashchange`. Desktop preserves the current workspace path and query when available and otherwise opens the configured origin at `/`. Blasto Bots supplies the frozen documentation and the Help Assistant powered by Blasto Core.

## Files and context

The composer in conversations and Shared Spaces accepts several files at once through Chromium's native file picker or drag and drop. The web app handles both with standard DOM events, so there is no upload bridge. Files dropped outside the composer are ignored, and the navigation guard blocks `file://` URLs.

| Rule | Value |
| --- | --- |
| Per message | Up to 10 files and 50 MB in total. Each category also has its own size limit |
| Allowed | Images, PDFs, Office documents and spreadsheets, plain text and non-script source, audio, video and archives |
| Archives | `.zip`, `.tar`, `.gz`, `.tar.gz`, `.tgz`, `.bz2`, `.xz`, `.7z` |
| Blocked | Executables, scripts, active HTML, SVG and files with macros |

The Bots server owns and enforces these rules. `GET /api/attachments/policy` is the authoritative list, and desktop does not check files itself. Uploads go to `POST /api/attachments`.

Attachments download from `/api/attachments/{id}`. Desktop sanitizes the suggested filename, removing paths, control characters and text direction overrides, then asks where to save. It never opens or runs a downloaded file. Clicking the completion notification only reveals it in its folder.

The web workspace shows the context usage indicator from the server's `context_usage` field and `GET /api/threads/{id}/context`. Desktop does not build, estimate or duplicate context.

Keep this contract in sync with [blastoinc/bots](https://github.com/blastoinc/bots) and [blastoinc/bots-mobile](https://github.com/blastoinc/bots-mobile).

## Session and sign-in

All workspace windows share `persist:blasto-bots`. Users upgrading from the previous partition may need to sign in again. Setup, login and logout use the workspace's `/api/setup`, `/api/login` and `/api/logout`. Email verification and password reset stay with the web service. WebAuthn depends on Chromium, the OS and the site's relying party configuration. Verify passkeys on each target OS.

For browser-based GitHub OAuth or SSO on a workspace without Blasto Core sign-in, register `window.blastoDesktop.onAuthCallback(handler)` before calling `startOAuthFlow('loopback')` or `startOAuthFlow('protocol')` on the same bridge in the primary workspace. The promise indicates whether the browser launched. The service must accept `redirect_uri` and `state` on `/auth/github`, validate the destination and return to the requested callback. The handler receives decoded fields for server-side validation and exchange. Browser cookies do not transfer from the system browser.

- Loopback listens on an ephemeral IPv4 port at `http://127.0.0.1:{port}/auth/callback`. Return the original state with a code or token. The localized page contains no credentials.
- Protocol accepts `blasto-bots://auth/callback?code=…&state=…` or a token response. Prefer state even for tokens. For legacy token-only responses the service must independently bind the token to the initiating login.
- Each flow expires after three minutes and ends on successful delivery, document navigation or quit. Unsolicited cold-start callbacks are ignored.

### Shared Blasto Core sign-in

A workspace uses Blasto Core when `/api/auth/status` or `/api/auth/session` returns `sso_enabled: true` with `sso_login_url: "/api/auth/sso/login"`. Desktop reads the Core origin from the redirect of that URL and checks it against `/.well-known/openid-configuration`.

- The signed-out card asks for one Blasto URL and **Sign in with Blasto Core**. The last entered URL is remembered. Bare hostnames become HTTPS. Explicit `http://localhost` and `http://127.0.0.1` addresses are allowed. Password, token and GitHub sign-in stay under **More options** for workspaces without Core. The password form uses `method="post"`, `name="username"` with `autocomplete="username"`, `name="password"` with `autocomplete="current-password"`, and a submit button.
- **Sign in with Blasto Core** in the app menu, the workspace's own sign-in link and `startOAuthFlow` all open the entered self-hosted Core URL in the system browser with Authorization Code and PKCE S256. The Core session in that browser is shared with the other Blasto apps. `onAuthCallback` is not called. Desktop reloads the workspace when sign-in finishes. Opening that Core URL lets OS and browser password managers match any customer host.
- **Sign in with QR code** creates a Blasto Core challenge with `POST /api/auth/qr/create` and `{ "mode": "approve" }`, shows `blasto://qr-login?v=1&core=<encodedCoreUrl>&mode=approve&challenge=<challengeId>`, and polls `GET /api/auth/qr/status?challengeId=...&clientId=bots-desktop` with `X-QR-Poll-Token`. Core issues the tokens for that client. An `approved` status signs in and saves the account in `shared-accounts.json`.
- The signed-in account switcher can **Link a mobile device (QR code)** with `POST /api/auth/qr/create` and `{ "mode": "link" }`. The code is `blasto://qr-login?v=1&core=<encodedCoreUrl>&mode=link&code=<code>`, with the code taken from the `qrUri` that Core returns, and a live countdown and refresh.
- Desktop keeps the tokens in the main process and adds the access token as a Bearer header to workspace requests only. It renews the token when needed. The same login is stored for every Blasto desktop app in the OS Blasto directory as `shared-accounts.json`, with tokens protected by AES-256-GCM. A lock file lets one app write at a time, and accounts and fields that Bots does not know stay as they are. If another app renews the shared login first, Bots uses its tokens instead of signing out, and the open page stays.
- The header account switcher restores the active shared account on launch, window focus and file changes. It can switch accounts, add another account, link a mobile device with a QR code, sign out, or sign out of all accounts.
- **Sign out of all Blasto apps** ends the Core session at `end_session_endpoint` with `id_token_hint`. QR sign-in returns no ID token until the first renewal, so sign-out before that posts the access token to `/revoke`. Signing out in the web client does the same.
- The main window may show only `/authorize`, `/api/auth/sso/*` and `/logout` on that exact Core origin.

Register a public client in Core with the ID `bots-desktop`, the app `bots` and the redirect URIs `http://127.0.0.1:*/auth/callback` and `blasto-bots://auth/callback`. Without that client, sign-in opens inside the main window and is not shared with other apps. To use another client or to fix the Core origin, set `ssoClientId` or `coreOrigin` in `settings.json` while the app is closed. Both return to their defaults when you connect to another workspace.

## Language, theme and native features

Workspace requests carry the selected Accept-Language value from [the language contract](../spec/i18n.json). The workspace uses the language saved in the account first and this header second. A language change in Desktop reaches the workspace the next time it loads. Desktop does not change `lang` on a workspace page, because the web client reads it as its current language. `onLocaleChanged(language => …)` and `blasto:locale-change` with `detail.language` still report the change.

Appearance uses `theme_preference`: `system` (default, follows the operating system), `light` (Warm Light) or `dark` (Focused Dark). Desktop caches that value in `settings.json` and applies it before the first window paints. Local Settings shows a System / Light / Dark control. Theme subscribers receive `{ source, dark, theme_preference, resolved }` via `onThemeChanged` or `blasto:theme-change`. `source` remains the stored preference so older listeners keep working. When a workspace is connected, desktop reads and writes `/api/profile/theme` so Blasto Core stays the source of truth. If that profile is unavailable, the local cache stands.

The web client keeps its choice in the `blasto_theme_preference` cookie and reads it before the first paint. Desktop writes the same cookie when it connects and when the choice changes, and saves a choice that someone makes in the web client. Both always show the same theme, also without Blasto Core.

The colors match `src/theme_ui.ts` in blastoinc/bots. Text uses the bundled Geist font and headings use the serif font in both themes. The local sign-in screen uses the same card as the web sign-in page. Bridge subscriptions return an unsubscribe function.

HTTPS event streams pass through. WebSockets must match the workspace authority. Use WSS in production because Chromium mixed-content rules still apply. Audio capture requires user consent. The current web workspace does not ask for it. Standard file inputs use Chromium's picker. Downloads suggest a sanitized name in Downloads, prompt for a destination and show progress and completion where native notifications are supported. Click completion to reveal the file. Right-click offers editing, spelling suggestions and link copying.

## Cross-app switcher

The desktop header reads authenticated GET `/api/entitlements` or GET `/api/app-switcher` through the workspace session. The server owns product scopes, operator access and ordering. The workspace signals a changed list through the `X-Blasto-Switcher-Revision` response header of `GET /api/state/unread`. Desktop also accepts `X-Entitlements-Revision` and a `blasto:entitlements-change` event with `detail.revision`. The revision is a hash of the list, so any different value refreshes it. Desktop collapses the switcher during suspension and leaves renewal to the workspace.

With multiple apps, use the top-left button or Cmd/Ctrl + K. Desktop tries the registered sibling handler first. Cmd/Ctrl + Enter requests the browser directly. Incoming `blasto-bots://open?origin=<encoded-origin>` links ask before changing workspaces. Explicit HTTP on localhost and 127.0.0.1 is allowed for a self-hosted loopback workspace. Core still requires HTTPS.
