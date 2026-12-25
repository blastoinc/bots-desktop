# Package signing

Signing is required for tag releases. Pull requests always build unsigned packages and need no credentials. A manual [Release workflow](../.github/workflows/release.yml) run can still produce unsigned packages when **sign** is clear.

| Build | How signing runs |
| --- | --- |
| Pull request | Always unsigned |
| Manual run | **Actions → Release → Run workflow**, choose `main`, check **sign** |
| Tag push | Always signs. Missing credentials fail the run |

With signing on, each platform job checks its credentials before it builds. A missing or malformed setting fails the run and names the setting. Unsigned packages are never substituted. Artifacts are named `signed-bots-desktop-<OS>` or `unsigned-bots-desktop-<OS>`.

All three platforms sign together, so finish all three sections before the first signed tag.

## Where to store the settings

Open **Settings → Secrets and variables → Actions** in [blastoinc/bots-desktop](https://github.com/blastoinc/bots-desktop/settings/secrets/actions) and add the names below as repository secrets and variables. Settings in `blastoinc/blasto` are not shared with this repository.

| Platform | Secrets | Variables |
| --- | --- | --- |
| macOS | `MACOS_CERTIFICATE_P12`, `MACOS_CERTIFICATE_PASSWORD`, `APPLE_API_KEY_P8` | `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID` |
| Linux | `LINUX_GPG_PRIVATE_KEY`, `LINUX_GPG_PASSPHRASE` | `LINUX_GPG_FINGERPRINT` |
| Windows | `AZURE_SIGNER_NAME` | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_CERTIFICATE_PROFILE` |

The signing jobs also accept those variable names as secrets. The jobs reference a GitHub environment named `desktop-signing`. On GitHub Free, [private repositories cannot use environment secrets or branch rules](https://docs.github.com/actions/reference/workflows-and-actions/deployments-and-environments), so use repository settings and limit write access to people trusted to sign. On GitHub Team or higher, move the settings into that environment and restrict it to the `main` branch and `v*` tags.

The commands below use the [GitHub CLI](https://cli.github.com/). `gh secret set NAME` without input prompts for the value, which keeps it out of shell history.

## macOS: Developer ID and notarization

You need a paid Apple Developer Program membership. Only the [Account Holder](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) can create Developer ID certificates.

1. On a Mac, open **Keychain Access → Certificate Assistant → Request a Certificate From a Certificate Authority**. Enter your email and save the request to disk.
2. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/certificates/list), add a certificate of type **Developer ID Application**. Upload the request, download the certificate and open it to install it. Developer ID Installer and Apple Distribution certificates will not work.
3. In Keychain Access under **My Certificates**, confirm that the certificate expands to show a private key. Export it as a `.p12` file with a strong password.
4. Store the certificate and its password, then delete the `.p12` file or move it to a password manager.

   ```sh
   base64 < DeveloperID.p12 | tr -d '\n' | gh secret set MACOS_CERTIFICATE_P12 --repo blastoinc/bots-desktop
   gh secret set MACOS_CERTIFICATE_PASSWORD --repo blastoinc/bots-desktop
   ```

5. As an admin, open [App Store Connect → Users and Access → Integrations](https://appstoreconnect.apple.com/access/integrations/api) and choose **Team Keys**. Individual keys do not work for notarization. Create a key with the **Developer** role and download the `.p8` file. Apple lets you download it only once.
6. Copy the **Key ID** and the **Issuer ID** from that page.

   ```sh
   gh secret set APPLE_API_KEY_P8 --repo blastoinc/bots-desktop < AuthKey_YOUR_KEY_ID.p8
   gh variable set APPLE_API_KEY_ID --repo blastoinc/bots-desktop --body "YOUR_KEY_ID"
   gh variable set APPLE_API_ISSUER_ID --repo blastoinc/bots-desktop --body "YOUR_ISSUER_ID"
   ```

The job signs with the hardened runtime, notarizes with `notarytool` and staples both apps, then packages them. It checks the certificate type, Team ID, Gatekeeper result and stapled ticket on arm64 and x64. The notarized app is inside the DMG and ZIP. The DMG container itself is not signed.

If notarization is refused, sign in to the developer account and accept any pending agreement. Revoke a leaked API key in App Store Connect and store a replacement.

## Linux: GPG

Use a key dedicated to package signing.

1. Generate it in a temporary keyring. Enter a strong passphrase when prompted.

   ```sh
   export GNUPGHOME="$(mktemp -d)"
   gpg --quick-generate-key "Blasto Inc Linux packages <support@blasto.dev>" rsa4096 sign 3y
   gpg --list-secret-keys --fingerprint
   ```

2. Store the key, passphrase and fingerprint. The keyring must hold only this key. Use the full 40-character fingerprint.

   ```sh
   gpg --armor --export-secret-keys | gh secret set LINUX_GPG_PRIVATE_KEY --repo blastoinc/bots-desktop
   gh secret set LINUX_GPG_PASSPHRASE --repo blastoinc/bots-desktop
   gh variable set LINUX_GPG_FINGERPRINT --repo blastoinc/bots-desktop --body "PASTE_THE_FINGERPRINT"
   ```

3. Back up the exported key, its passphrase and the revocation certificate from `$GNUPGHOME/openpgp-revocs.d` offline. GitHub cannot return a stored secret. Then remove the temporary keyring.
4. Publish the fingerprint on blasto.dev so users can compare it. The signing job also prints it. The job refuses a private key whose fingerprint differs from `LINUX_GPG_FINGERPRINT`.

Each AppImage and Debian package gets a detached `.asc` signature. The job also writes `SHA256SUMS`, signs that file as `SHA256SUMS.asc` and publishes the public key as `blasto-release-key.asc`. Users verify a download with:

```sh
gpg --import blasto-release-key.asc
gpg --fingerprint
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
gpg --verify Blasto-Bots-Desktop-1.0.0-linux-amd64.deb.asc Blasto-Bots-Desktop-1.0.0-linux-amd64.deb
```

`apt` and the AppImage updater do not check detached signatures automatically. Before the key expires, extend it with `gpg --quick-set-expire`, update the secret and republish the public key.

## Windows: Azure Artifact Signing

This follows the [blastoinc/blasto signing setup](https://github.com/blastoinc/blasto/blob/main/packaging/windows/SIGNING.md). GitHub signs in with short-lived OIDC tokens. There is no PFX file or Azure client secret, and `WINDOWS_CERT` and `WINDOWS_PASSWORD` are no longer used.

If the Blasto account and Public Trust certificate profile already exist, reuse them and start at step 3.

1. In the Azure portal, register the `Microsoft.CodeSigning` resource provider and create an [Artifact Signing account](https://learn.microsoft.com/azure/artifact-signing/quickstart).
2. Complete identity validation. Once it shows **Completed**, create a certificate profile of type **Public Trust**.
3. In **Microsoft Entra ID → App registrations**, open the Blasto signing app or create a single-tenant app with no redirect URI.
4. Under **Certificates & secrets → Federated credentials**, choose **Add credential → Other issuer**. The credential for `blastoinc/blasto` does not cover this repository.

   | Field | Value |
   | --- | --- |
   | Issuer | `https://token.actions.githubusercontent.com` |
   | Subject | `repo:blastoinc@372207722/bots-desktop@1507285241:environment:desktop-signing` |
   | Audience | `api://AzureADTokenExchange` |

5. On the certificate profile, open **Access control (IAM)** and assign **Artifact Signing Certificate Profile Signer** to the app. An app already used by `blastoinc/blasto` with the same profile has this role.
6. Add the variables and secret.

   | Kind | Name | Value |
   | --- | --- | --- |
   | Variable | `AZURE_CLIENT_ID` | App registration → Application (client) ID |
   | Variable | `AZURE_TENANT_ID` | App registration → Directory (tenant) ID |
   | Variable | `AZURE_SUBSCRIPTION_ID` | Signing account → Overview → Subscription ID |
   | Variable | `AZURE_SIGNING_ENDPOINT` | Signing account → Overview → Account URI, such as `https://eus.codesigning.azure.net` |
   | Variable | `AZURE_SIGNING_ACCOUNT` | Signing account name |
   | Variable | `AZURE_CERTIFICATE_PROFILE` | Certificate profile name |
   | Secret | `AZURE_SIGNER_NAME` | Exact certificate common name, without `CN=` |

The job builds the app and signs the app executable with `azure/artifact-signing-action`. It then packages the signed app. During packaging, a hook uses the same Azure session to sign the elevation helper, uninstaller and NSIS installer. The build checks trust, timestamp and publisher on the app and the installer. The publisher name is also stored in the app so the updater can reject installers signed by anyone else. Plan updates carefully if the certificate name ever changes.

| Error | Check |
| --- | --- |
| `AADSTS70025` or `AADSTS700213` | The app lacks a federated credential with the exact subject above |
| No subscriptions found | The app has no role on the certificate profile, or the subscription ID is wrong |
| 403 while signing | Endpoint region, account and profile names, and the signer role |
| Certificate name differs | `AZURE_SIGNER_NAME` must match the common name, including case |

## Try it

1. Run **Release** from `main` with **sign** checked. A manual run never creates a release.
2. Download the three `signed-bots-desktop-<OS>` artifacts and install each one on a clean machine.
3. Push a matching `v*` tag when the signed packages should become a draft release. The tag build fails if any signing credential is missing.

Signed files show the publisher's certificate details to anyone who downloads them. For an individual Azure identity, this includes the person's name and location. Review the certificate subject before distributing files.

Next, see [how releases are drafted and distributed](DESKTOP_RELEASE.md).
