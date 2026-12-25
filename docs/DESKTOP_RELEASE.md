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

Set `RELEASE_TOKEN` to a repository-scoped GitHub token with contents write access. Pushing a v-prefixed tag that matches the package version then signs every package and creates one draft release after all three platforms succeed. Without the token, a signed tag build produces workflow artifacts only. A tag build fails if any signing credential is missing. If a draft for the tag already exists, review and remove it before retrying.

Before publishing the draft, install each package. Inspect macOS notarization, Windows signature status and Linux signatures. Check both Mac architectures. Keep installer names, ZIPs, blockmaps and all latest update YAML files exactly as generated. Verify each metadata URL, size and SHA-512 against the uploaded artifact.

## Distribute signed installers

There is no public download location for Bots Desktop yet. As of December 2026, blasto.dev has no download page and links to no Bots Desktop installer. The repository can stay private because customers only need the built packages.

The recommended path is a public, read-only Cloudflare R2 bucket on `downloads.blasto.dev`, linked from [blasto.dev/bots](https://blasto.dev/bots/). Neither the bucket nor the links exist until an operator creates them.

1. In the Cloudflare account that hosts blasto.dev, create an R2 bucket for downloads. Under **Settings → Custom Domains**, connect `downloads.blasto.dev`. Leave the `r2.dev` URL disabled. Use this bucket for public files only.
2. Take the files from the reviewed draft release. Never upload `unsigned-` artifacts.
3. Upload everything to `bots-desktop/`, keeping the filenames. Upload the `latest*.yml` files last so they never point to a missing package.

   ```text
   https://downloads.blasto.dev/bots-desktop/Blasto-Bots-Desktop-1.0.0-mac-arm64.dmg
   https://downloads.blasto.dev/bots-desktop/Blasto-Bots-Desktop-1.0.0-mac-x64.dmg
   https://downloads.blasto.dev/bots-desktop/Blasto-Bots-Desktop-1.0.0-win-x64.exe
   https://downloads.blasto.dev/bots-desktop/Blasto-Bots-Desktop-1.0.0-linux-x86_64.AppImage
   https://downloads.blasto.dev/bots-desktop/Blasto-Bots-Desktop-1.0.0-linux-amd64.deb
   https://downloads.blasto.dev/bots-desktop/SHA256SUMS
   https://downloads.blasto.dev/bots-desktop/SHA256SUMS.asc
   https://downloads.blasto.dev/bots-desktop/blasto-release-key.asc
   ```

4. Never replace a versioned file after publication. Ship a higher version instead. Give versioned files a long cache lifetime and `latest*.yml` a short one.
5. Download each file in a signed-out browser and check its signature again.
6. In the blastoinc/website repository, add English and Spanish download links to the Bots page. Label the two Mac builds Apple silicon and Intel. Show the Linux key fingerprint and [verification commands](CODE_SIGNING.md#linux-gpg).
7. Publish the draft in this repository as the internal record of what shipped.

Anyone with a link can download the installers. Access to a workspace still requires sign-in. Packages hold only compiled output. `npm run build` bundles and minifies `src/` into `dist-app/`, and `scripts/verify-compiled.js` blocks the upload if an `app.asar` contains raw source, source maps, tests, specs or `node_modules`. Keep credentials out of the packages.

## Update behavior

Packaged clients check for updates at startup outside recovery mode. The user confirms download and restart separately. Prereleases, downgrades and automatic installation at quit are disabled. Linux updates run only for AppImage. For a faulty release, withdraw the affected assets and ship a corrected higher version. Preserve settings migrations across upgrades.

**Updates do not reach customers yet.** The updater reads GitHub Releases, which returns an error to clients without access to this private repository. Never ship a GitHub token in the app to work around this. Once the public location is live and before the first public release, change `publish` in electron-builder.yml to the `generic` provider with `https://downloads.blasto.dev/bots-desktop`, and update `updates` in spec/service.json and the packaging test to match. Clients installed before that change need one manual download.
