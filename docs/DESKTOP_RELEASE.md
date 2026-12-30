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

Use the [Draft release workflow](#create-the-draft) for anything customers will download, because only it signs the checksums of every file. A tag can still create a draft for internal use, which **Publish download** refuses.

For tag drafts, set `RELEASE_TOKEN` to a repository-scoped GitHub token with contents write access. Pushing a v-prefixed tag that matches the package version then signs every package and creates one draft release after all three platforms succeed. Without the token, a signed tag build produces workflow artifacts only. A tag build fails if any signing credential is missing. If a draft for the tag already exists, review and remove it before retrying.

Keep that draft unpublished. Before publishing a version, install each package. Inspect macOS notarization, Windows signature status and Linux signatures. Check both Mac architectures. Keep installer names, ZIPs, blockmaps and all latest update YAML files exactly as generated. Verify each metadata URL, size and SHA-512 against the uploaded artifact.

## Distribute signed installers

The published GitHub Release is the download. Nothing is copied to another host.

| Part | Address |
| --- | --- |
| Current version | `https://github.com/blastoinc/bots-desktop/releases/latest/download/` followed by `Blasto-Bots-Desktop-mac-arm64.dmg`, `Blasto-Bots-Desktop-mac-x64.dmg`, `Blasto-Bots-Desktop-windows-x64.exe`, `Blasto-Bots-Desktop-linux-x64.AppImage` or `Blasto-Bots-Desktop-linux-x64.deb` |
| Every version | `https://github.com/blastoinc/bots-desktop/releases/download/v1.0.0/Blasto-Bots-Desktop-1.0.0-mac-arm64.dmg` and so on, with `SHA256SUMS` and the signatures |
| Updates | `latest.yml`, `latest-mac.yml` and `latest-linux.yml` in the latest release. Installed apps read them. |

Every release also holds its packages under the names without a version. [blasto.dev/download](https://blasto.dev/download/) links to them, so a new version needs no website change. Never rename them.

These links work only while this repository is public. Never put a GitHub token in a public link or in the app.

### Create the draft

1. Run **Actions > Release** on `main`. Every platform must finish signed.
2. Run **Actions > Draft release** on `main` with the number at the end of that run's address. It checks the Linux signatures, writes and signs `SHA256SUMS` for every file, and saves a draft release. It also adds a copy of each package under the name of its [download link](#distribute-signed-installers), so the signature covers the copies. It refuses unsigned runs and versions that already have a release.
3. Install and test the packages from the draft. Then run **Publish download**. Do not publish the draft by hand, because that workflow checks it first.

### Publish a version

Run **Actions > Publish download** on `main` and enter the version, such as `1.0.0`. The workflow:

1. Stops with a message while the repository is private. Nothing changes.
2. Checks the signature of `SHA256SUMS` against `LINUX_GPG_FINGERPRINT`, every file against `SHA256SUMS`, the copies for the download links and the update files.
3. Publishes the draft and marks it as the latest release. This creates the version tag on the commit that was built. This is the step that offers the update to installed apps.
4. Downloads from the public links without signing in and compares the result with the release.

A draft that was signed without the copies is refused, because adding a file would need a new signature. Release a new version instead. Never change the files of a signed release.

To go back, run the workflow again with the earlier version. It becomes the latest release again. Installed apps never downgrade, so correct a faulty release with a higher version. To withdraw a version, go back first, then delete its release.

Installed apps keep the address of this repository. Never rename or move it.

## Update behavior

Packaged clients check for updates once after each start, when the workspace page has loaded or after ten seconds. People can also choose **Check for updates** in the app menu, which tells them the result. Recovery mode skips the check. The user confirms download and restart separately. Prereleases, downgrades and automatic installation at quit are disabled. Linux updates run only for AppImage. For a faulty release, withdraw the affected assets and ship a corrected higher version. Preserve settings migrations across upgrades.

It asks github.com for the latest release of this repository and contacts GitHub's download servers only. There are no staged rollouts. `electron-updater` would send a random ID of the installation with each request, so src/main/updater.js replaces it with the same fixed value for everyone. The library still writes its random ID to a file on the computer, but never sends it.
