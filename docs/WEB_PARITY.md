# Blasto Bots web integration

Desktop loads the configured HTTPS workspace. The deployed version of [blastoinc/bots](https://github.com/blastoinc/bots) supplies the web UI, authentication, permissions and APIs. This document describes the expected contract. Verify it against the deployed web revision before release.

## Navigation

The View menu and tray share these destinations. Use Cmd on macOS and Ctrl elsewhere.

| Shortcut | Deep link | Web view and capabilities | Desktop support |
| --- | --- | --- | --- |
| Cmd/Ctrl+7 | `blasto-bots://home` | `/` for DMs, visible handoffs, operations, planning and learned context | Shared login, history, find and zoom |
| Cmd/Ctrl+1 | `blasto-bots://bots` | `/bots`, active bots at `/api/bots`, icon upload at `/api/bots/{id}/icon` and generation at `/api/icons/generate` | Tray counts, native file picker and bot links |
| Cmd/Ctrl+2 | `blasto-bots://rooms` | `/rooms` and `/api/rooms` for collaboration and voice | Room links, microphone consent and voice_ws |
| Cmd/Ctrl+3 | `blasto-bots://approvals` | `/approvals` | Tray count and native notifications open review only |
| Cmd/Ctrl+4 | `blasto-bots://remote` | `/remote`, `/api/remote-sessions` and `/api/browser/sessions` | Live handoff via popOut(id), focusRemote(id) or same-origin popup at /remote/id |
| Cmd/Ctrl+5 | `blasto-bots://connectors` | `/connectors`, Core Secrets at `/api/secrets` and `/api/connectors/1password` | Web app handles secret values and connector authorization |
| Cmd/Ctrl+6 | `blasto-bots://workspace/settings` | `/settings` | Cmd/Ctrl+, and `blasto-bots://settings` still open local preferences |

The app also accepts bot, room, approval and remote links with a single ID as described in the README.

## Help

The native Help menu, deep links and workspace bridge target the main window. The web app can detect `window.blastoDesktop.platform === 'desktop'` and call either method without arguments.

| Shortcut | Deep link | Bridge method | Workspace hash |
| --- | --- | --- | --- |
| F1 | `blasto-bots://help/docs` | `openHelpDocs()` | `#help/docs` |
| Cmd/Ctrl+Shift+H | `blasto-bots://help/assistant` | `openHelpAssistant()` | `#help/assistant` |

Handle the hash on initial load and on `hashchange`. Desktop preserves the current workspace path and query when available and otherwise opens the configured origin at `/`. Blasto Bots supplies the frozen documentation and the Help Assistant powered by Blasto Core.

## Session and sign-in

All workspace windows share `persist:blasto-bots`. Users upgrading from the previous partition may need to sign in again. Setup, login and logout use the workspace's `/api/setup`, `/api/login` and `/api/logout`. Email verification and password reset stay with the web service. WebAuthn depends on Chromium, the OS and the site's relying party configuration. Verify passkeys on each target OS.

For browser-based GitHub OAuth or SSO, register `window.blastoDesktop.onAuthCallback(handler)` before calling `startOAuthFlow('loopback')` or `startOAuthFlow('protocol')` on the same bridge in the primary workspace. The promise indicates whether the browser launched. The service must accept `redirect_uri` and `state` on `/auth/github`, validate the destination and return to the requested callback. The handler receives decoded fields for server-side validation and exchange. Browser cookies do not transfer from the system browser.

- Loopback listens on an ephemeral IPv4 port at `http://127.0.0.1:{port}/auth/callback`. Return the original state with a code or token. The localized page contains no credentials.
- Protocol accepts `blasto-bots://auth/callback?code=…&state=…` or a token response. Prefer state even for tokens. For legacy token-only responses the service must independently bind the token to the initiating login.
- Each flow expires after three minutes and ends on successful delivery, document navigation or quit. Unsolicited cold-start callbacks are ignored.

## Language, theme and native features

Workspace requests carry the selected Accept-Language value from [the language contract](../spec/i18n.json). Listen for `onLocaleChanged(language => …)` or `blasto:locale-change` with `detail.language` to switch translations without discarding drafts or disconnecting calls. The preload sets the document language. The web app must implement live translation changes. Theme subscribers receive `{ source, dark }` via `onThemeChanged` or `blasto:theme-change`. Bridge subscriptions return an unsubscribe function.

HTTPS event streams pass through. WebSockets must match the workspace authority. Use WSS in production because Chromium mixed-content rules still apply. Voice requires user consent for audio capture. Standard file inputs use Chromium's picker. Downloads suggest a sanitized name in Downloads, prompt for a destination and show progress and completion where native notifications are supported. Click completion to reveal the file. Right-click offers editing, spelling suggestions and link copying.
