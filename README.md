# Blasto Bots Desktop

Blasto Inc’s Electron client for [Blasto Bots](https://github.com/blastoinc/bots) runs on macOS, Windows and Linux. The default workspace is https://bots.blasto.dev.

## Get started

Public downloads are [not available yet](docs/DESKTOP_RELEASE.md#distribute-signed-installers). Team members with repository access can install a package from [GitHub Releases](https://github.com/blastoinc/bots-desktop/releases) or a Release workflow run. On first launch, confirm the HTTPS origin of a workspace you trust. Choose **Check connection** to probe the service, then **Connect** to sign in. The probe is optional because some deployments require authentication.

| Action | Shortcut |
| --- | --- |
| Workspace settings, language and appearance | Cmd/Ctrl + , |
| Bots | Cmd/Ctrl + 1 |
| Rooms | Cmd/Ctrl + 2 |
| Approvals | Cmd/Ctrl + 3 |
| Remote browser and desktop | Cmd/Ctrl + 4 |
| Connectors and secrets | Cmd/Ctrl + 5 |
| Web settings | Cmd/Ctrl + 6 |
| Workspace home | Cmd/Ctrl + 7 |
| Find in page | Cmd/Ctrl + F |
| Back and forward | Cmd/Ctrl + [ and ] |
| Documentation | F1 |
| Help Assistant | Cmd/Ctrl + Shift + H |
| Quit | Cmd/Ctrl + Q |

Closing the main window keeps the app in the tray. Open it again from the tray or by launching the app. The tray refreshes once a minute. An ellipsis means a count is unavailable. English and Spanish follow system preferences unless explicitly selected. Appearance follows `theme_preference`: System, Light or Dark.

## Workspace integration

See the [web integration contract](docs/WEB_PARITY.md) for language, theme, sign-in and navigation. The web client can also use these methods on `window.blastoDesktop`. Each takes a string ID and returns a promise of a boolean.

- `notifyApproval(id)` displays a native review request. Clicking it opens the approval page. Only the workspace can make approval decisions.
- `popOut(sessionId)` opens or focuses a live browser or desktop session.
- `focusRemote(sessionId)` focuses an existing session.

The **Help** menu opens the documentation frozen with your version of Blasto Bots and the Help Assistant powered by Blasto Core. Both open inside the workspace.

| Link | Destination |
| --- | --- |
| `blasto-bots://bot/123` | /bots/123 |
| `blasto-bots://room/team` | /rooms/team |
| `blasto-bots://approval/42` | /approvals/42 |
| `blasto-bots://remote/abc` | /remote/abc in a separate window |
| `blasto-bots://help/docs` | `#help/docs` |
| `blasto-bots://help/assistant` | `#help/assistant` |
| `blasto-bots://settings` | Local preferences |

IDs accept up to 128 ASCII letters, digits, underscores and hyphens. Links use the selected origin. External HTTPS and mail links open in the system handler. Cross-origin redirects are blocked, except to the sign-in and sign-out pages of the workspace's Blasto Core.

The client expects JSON from three same-origin GET endpoints. It recognizes capability names in an array or enabled-key map at the root or under `capabilities` at `/api/capabilities`. A successful JSON object from `/api/health` indicates connectivity unless it reports failure. At `/api/state`, the client reads `activeBotCount` and `pendingApprovalCount` or counts statuses in `bots` and `approvals`, optionally under `state`. The route and payload conventions above are integration assumptions to verify against the deployed service.

## Recovery and privacy

Settings live in Electron’s user data directory in `settings.json`. The app keeps six recent origins. Three successive unclean launches detected within 30 seconds of each respective start trigger recovery. Retry the workspace or reset preferences. Reset clears recent origins, appearance, language and saved bounds. Browser cookies and site data persist in the Blasto session. Sign out of the workspace before switching accounts. With [shared Blasto Core sign-in](docs/WEB_PARITY.md#shared-blasto-core-sign-in), the session is stored separately, encrypted by the OS, and signing out ends it in every Blasto app.

## Development

Use Node 22 and CommonJS. GitHub Actions installs dependencies, checks syntax, runs Node tests and packages installers. Keep tests, builds and Electron launches on CI. Local asset regeneration uses `node scripts/generate-icons.js`. Check individual files with `node --check`.

See the [service contract](spec/service.json), [language contract](spec/i18n.json), [release guide](docs/DESKTOP_RELEASE.md) and [signing setup](docs/CODE_SIGNING.md).
