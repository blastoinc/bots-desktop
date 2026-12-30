# Blasto Bots Desktop contributor guide

Read spec/service.blastospec, spec/service.json and spec/i18n.json before changing behavior. Preserve Blasto v5 additive compatibility with blastoinc/bots. Use Blasto, Blasto Inc, blastoinc and blasto.dev consistently.

- Use CommonJS JavaScript, Node 22 and sandboxed Electron. Keep context isolation, web security and spellcheck enabled and Node integration disabled in every window.
- Validate top-level IPC senders and IDs. Restrict settings to the exact bundled shell and workspace navigation to its HTTPS origin. Keep the preload bridge narrow. Approval actions only open review.
- Keep shared Blasto Core sign-in in src/main/sso.js. Trust only the exact Core HTTPS origin found through the workspace or set as `coreOrigin`, and only its sign-in and sign-out pages in the main window. Use the system browser with PKCE S256 and `/auth/callback`. Keep tokens in the main process, encrypted at rest, and send them only to the workspace origin. Sign-out must end the Core session. Leave password, token and `/auth/github` sign-in unchanged for workspaces without Core.
- Keep English and Spanish keys and placeholders identical, with nonempty translations. Format dates and times with Intl through src/shared/i18n.js.
- Keep frozen Documentation (`#help/docs`) and the Blasto Core-powered Help Assistant (`#help/assistant`) inside the configured workspace. Keep menu, bridge and deep-link destinations aligned.
- Leave upload rules, file processing and context budgeting to the Bots server. Desktop only hosts the web picker, drag and drop, downloads and context usage indicator. Never let a dropped file navigate a window or open a download automatically.
- Keep attachment and context contracts additive and sync changes with blastoinc/bots and blastoinc/bots-mobile. Update docs/WEB_PARITY.md, spec/service.json and spec/service.blastospec together.
- Preserve settings migrations, recovery and explicit update consent. Review docs/DESKTOP_RELEASE.md and docs/CODE_SIGNING.md before changing packaging. Keep pull request packages unsigned. Tag releases and manual Release runs sign every package and fail when a signing credential is missing.
- Ship compiled output only. Packages contain minified `dist-app/`, `assets/`, `LICENSE` and package.json, never raw source, source maps, tests, specs, scripts or `node_modules`. Development and tests run from `src/`. Add any new `__dirname` path to scripts/bundle-app.js and keep scripts/verify-compiled.js in CI and before every package upload.
- Run installs, tests, packaging and Electron smoke tests only on GitHub Actions. Local checks are limited to node --check and the built-in Node icon generator.
- Blasto Bots Desktop is free: add no license key, plan, limit or billing check, and call no host that Blasto runs. Downloads and updates come only from GitHub Releases, with the constant update ID in `src/main/updater.js`. Show every app that the workspace lists, except the retired Blasto Admin.
