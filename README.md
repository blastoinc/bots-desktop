# Blasto Bots Desktop

Blasto Inc’s Electron client for [Blasto Bots](https://github.com/blastoinc/bots) runs on macOS, Windows and Linux. Each customer enters the URL of their self-hosted Blasto stack.

Blasto Bots Desktop is free, with no license key, plan or limit. AI providers and hosting companies may still charge you for what your workspace uses.

## Get started

Download the app from [blasto.dev/download](https://blasto.dev/download/) or the [latest GitHub Release](https://github.com/blastoinc/bots-desktop/releases/latest). See [how versions are published](docs/DESKTOP_RELEASE.md#distribute-signed-installers). To look for a new version at any time, choose **Check for updates** in the app menu. On first launch, enter your self-hosted Blasto URL and choose **Sign in with Blasto Core**. That opens the entered Core URL in the system browser so a password manager can match the customer host. Bare hostnames become HTTPS. Explicit `http://localhost` and `http://127.0.0.1` addresses are allowed. **Sign in with QR code** shows a Blasto Core `v=1` approve code. **More options** holds connection checks, username and password sign-in, workspace sign-in without Core, language and appearance. When reopening Settings, language and appearance are shown first; expand **More options** to change or check the connection.

| Action | Shortcut |
| --- | --- |
| Workspace settings, language and appearance | Cmd/Ctrl + , |
| Workspace home | Cmd/Ctrl + 1 |
| Find in page | Cmd/Ctrl + F |
| Back and forward | Cmd/Ctrl + [ and ] |
| Documentation | F1 |
| Help Assistant | Cmd/Ctrl + Shift + H |
| Quit | Cmd/Ctrl + Q |

Closing the main window keeps the app in the tray. Open it again from the tray or by launching the app. The tray refreshes once a minute. It shows active bots and pending approvals only when the workspace reports those counts. English and Spanish follow system preferences unless explicitly selected. Appearance follows `theme_preference`: System, Light or Dark.

## Workspace integration

See the [web integration contract](docs/WEB_PARITY.md) for language, theme, sign-in and navigation. The web client can also use these methods on `window.blastoDesktop`. Each takes a string ID and returns a promise of a boolean.

- `notifyApproval(id)` displays a native review request. Clicking it brings the workspace forward, where the chat shows the approval. Only the workspace can make approval decisions.
- `popOut(sessionId)` opens or focuses the workspace page `/remote/{sessionId}` in its own window.
- `focusRemote(sessionId)` focuses an existing session window.

The current web workspace is one page and has no `/remote` page, so it does not call the last two.

The **Help** menu opens the documentation frozen with your version of Blasto Bots and the Help Assistant powered by Blasto Core. Both open inside the workspace.

| Link | Destination |
| --- | --- |
| `blasto-bots://home` or `blasto-bots://bots` | The workspace |
| `blasto-bots://bot/123` | The workspace |
| `blasto-bots://room/team` | The workspace |
| `blasto-bots://approval/42` | The workspace |
| `blasto-bots://remote/abc` | The workspace |
| `blasto-bots://help/docs` | `#help/docs` |
| `blasto-bots://help/assistant` | `#help/assistant` |
| `blasto-bots://settings` | Local preferences |

IDs accept up to 128 ASCII letters, digits, underscores and hyphens. The web workspace has no address for a single bot, room, approval or session, so these links bring the workspace forward and keep the open chat. Links use the selected origin. External HTTPS and mail links open in the system handler. Cross-origin redirects are blocked, except to the sign-in and sign-out pages of the workspace's Blasto Core.

The client expects JSON from three same-origin GET endpoints. It recognizes capability names in an array or enabled-key map at the root or under `capabilities` at `/api/capabilities`. A successful JSON object from `/api/health` indicates connectivity unless it reports failure. At `/api/state`, the client reads `activeBotCount` and `pendingApprovalCount` or counts statuses in `bots` and `approvals`, optionally under `state`. Without them the tray shows no count. The route and payload conventions above are integration assumptions to verify against the deployed service.

## Recovery and privacy

Settings live in Electron’s user data directory in `settings.json`. The app keeps six recent origins and the last entered Blasto URL. Three successive unclean launches detected within 30 seconds of each respective start trigger recovery. Retry the workspace or reset preferences. Reset clears recent origins, appearance, language and saved bounds. Browser cookies and site data persist in the Blasto session. Shared accounts live in the OS Blasto directory so every Blasto desktop app can restore the same login. With [shared Blasto Core sign-in](docs/WEB_PARITY.md#shared-blasto-core-sign-in), tokens stay in the main process and signing out ends the Core session.

## Development

Use Node 22 and CommonJS. GitHub Actions installs dependencies, checks syntax, runs Node tests and packages installers. Keep tests, builds and Electron launches on CI. Local asset regeneration uses `node scripts/generate-icons.js`. Check individual files with `node --check`.

See the [service contract](spec/service.blastospec), [language contract](spec/i18n.json), [release guide](docs/DESKTOP_RELEASE.md) and [signing setup](docs/CODE_SIGNING.md).
