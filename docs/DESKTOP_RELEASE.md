# Desktop releases

## Prepare

1. Review the GitHub Actions CI run and update the version in package.json. Keep the application ID stable so installed clients can find updates.
2. Open a pull request that changes packaging files to build unsigned packages. Each runner installs dependencies with Node 22, checks syntax, runs tests and builds packages. Download the per-OS artifacts.
3. Configure [package signing](CODE_SIGNING.md) and run the Release workflow from `main`. A manual run always signs, never uploads to Releases, and fails if a credential is missing. Restrict tag creation and workflow changes to trusted maintainers. Keep signing material out of source control and logs.

Pull requests that change packaging files also build unsigned packages on all three platforms. Tag releases and manual Release runs always sign and fail if a credential is missing.

| Target | Outputs | With signing on |
| --- | --- | --- |
| macOS | arm64 and x64 DMGs and ZIPs. Keep ZIPs for updates. Review the JIT entitlement in build/entitlements.mac.plist with each Electron upgrade. | Developer ID Application signature with the hardened runtime, notarized with `notarytool` and stapled on both the `.app` and the `.dmg` |
| Windows | x64 NSIS installer | App, elevation helper, uninstaller and installer signed with Azure Artifact Signing |
| Linux | x64 AppImage and Debian packages. AppImage users need executable permissions and desktop integration for protocol registration. Replace Debian packages via the system package manager. | Detached GPG `.asc` signature per package, `SHA256SUMS`, `SHA256SUMS.asc` and `blasto-release-key.asc` |

## Stage an internal release

GitHub Releases in this private repository are an internal release record. Customers cannot open them.

Use the [Draft release workflow](#create-the-draft) for anything customers will download, because only it signs the checksums of every file. A tag can still create a draft for internal use, which **Publish download** refuses.

For tag drafts, set `RELEASE_TOKEN` to a repository-scoped GitHub token with contents write access. Pushing a v-prefixed tag that matches the package version then signs every package and creates one draft release after all three platforms succeed. Without the token, a signed tag build produces workflow artifacts only. A tag build fails if any signing credential is missing. If a draft for the tag already exists, review and remove it before retrying.

Before publishing the draft, install each package. Inspect macOS notarization, Windows signature status and Linux signatures. Check both Mac architectures. Keep installer names, ZIPs, blockmaps and all latest update YAML files exactly as generated. Verify each metadata URL, size and SHA-512 against the uploaded artifact.

## Distribute signed installers

This repository is private, so customers cannot open its GitHub Releases. Keep those releases as the internal record of what was built, signed and approved. Never put a GitHub token in a public link or in the app.

Customers download from a public Cloudflare R2 bucket. [blasto.dev/download](https://blasto.dev/download/) links to it.

| Part | Value |
| --- | --- |
| Bucket | `blasto-downloads`, used only for public files |
| Address | `https://downloads.blasto.dev`, connected as the bucket's custom domain |
| Current version | `/bots-desktop/latest/` with `Blasto-Bots-Desktop-mac-arm64.dmg`, `Blasto-Bots-Desktop-mac-x64.dmg`, `Blasto-Bots-Desktop-windows-x64.exe`, `Blasto-Bots-Desktop-linux-x64.AppImage`, `Blasto-Bots-Desktop-linux-x64.deb` |
| Every version | `/bots-desktop/v1.0.0/Blasto-Bots-Desktop-1.0.0-mac-arm64.dmg` and so on, with `SHA256SUMS` and the signatures |
| Updates | `/bots-desktop/latest.yml`, `latest-mac.yml` and `latest-linux.yml`. Installed apps read them. |

The names under `latest/` stay the same for every version, so a new version needs no website change. Never rename them.

### Set up once

Create an R2 account token with **Object Read & Write** for the `blasto-downloads` bucket only. Store its two values in this repository as the secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. The Linux signing secrets must be set too.

### Create the draft

1. Run **Actions > Release** on `main`. Every platform must finish signed.
2. Run **Actions > Draft release** on `main` with the number at the end of that run's address. It checks the Linux signatures, writes and signs `SHA256SUMS` for every file, and saves a draft release. It refuses unsigned runs and versions that already have a release.
3. Install and test the packages from the draft, then publish the draft in GitHub. This is the approval.

### Publish a version

Run **Actions > Publish download** on `main` and enter the version, such as `1.0.0`. The workflow:

1. Downloads the files of the published release. It refuses a draft.
2. Checks the signature of `SHA256SUMS` against `LINUX_GPG_FINGERPRINT` and every file against `SHA256SUMS`.
3. Uploads the version to its own folder. A published version is never replaced with other files.
4. Points the names under `latest/` to this version.
5. Uploads `latest*.yml` last. This is the step that offers the update to installed apps. Then it checks that the public address serves the files.

To go back, run the workflow again with the earlier version. Installed apps never downgrade, so correct a faulty release with a higher version. To withdraw a version, go back first, then delete its folder and purge it from the Cloudflare cache.

Installed apps keep the update address they were built with. Never change `publish.url` in `electron-builder.yml`.

## Update behavior

Packaged clients check for updates once after each start, when the workspace page has loaded or after ten seconds. Recovery mode skips the check. The user confirms download and restart separately. Prereleases, downgrades and automatic installation at quit are disabled. Linux updates run only for AppImage. For a faulty release, withdraw the affected assets and ship a corrected higher version. Preserve settings migrations across upgrades.

Updates come from `https://downloads.blasto.dev/bots-desktop`. Never ship a GitHub token in the app.
