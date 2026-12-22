# Desktop releases

## Prepare

1. Review the GitHub Actions CI run and update the version in package.json. Keep the application ID and GitHub provider stable so installed clients can find updates.
2. Run the Release workflow manually. Each runner installs dependencies with Node 22, checks syntax, runs tests, then invokes electron-builder with publishing disabled. Download the per-OS artifacts. Manual dispatch never uploads to Releases, even on a tag.
3. Configure repository secrets for a signed release. Restrict tag creation and workflow changes to trusted maintainers. Keep signing material out of source control and logs.

| Target | Inputs and outputs |
| --- | --- |
| macOS | Set MAC_CERT to a base64 Developer ID Application PKCS#12 export and MAC_PASSWORD to its password. Set APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID for notarization. The hardened runtime uses build/entitlements.mac.plist. Review the JIT entitlement with each Electron upgrade. Build both arm64 and x64 DMGs and ZIPs. Keep ZIPs for updates. |
| Windows | Set WINDOWS_CERT to the base64 signing PFX and WINDOWS_PASSWORD to its password. Electron Builder signs the x64 app and NSIS installer. Check the publisher identity and timestamp before distribution. |
| Linux | The Ubuntu runner produces x64 AppImage and Debian packages. AppImage users need executable permissions and desktop integration for protocol registration. Replace Debian packages via the system package manager. |

## Stage and publish

Set RELEASE_TOKEN to a repository-scoped GitHub token with contents write access. A push of a v-prefixed tag matching the package version enables uploads to a draft release. Without the token, a tag build produces workflow artifacts only. Signing credentials are required for macOS and Windows uploads. A failed matrix can leave a partial draft.

Before publishing, verify that every runner succeeded. Inspect macOS signature, notarization and stapling results, Windows signature status and Linux package metadata. Check both Mac architectures. Retain installer names, ZIPs, blockmaps and all latest update YAML files exactly as generated. Verify each metadata URL, size and SHA-512 against the uploaded artifact. Publish the complete draft as a stable GitHub Release after review.

## Update behavior

Packaged clients check GitHub Releases at startup outside recovery mode. The user confirms download and restart separately. Prereleases, downgrades and automatic installation at quit are disabled. Linux updates run only for AppImage. For a faulty release, withdraw the affected assets and ship a corrected higher version. Preserve settings migrations across upgrades.
