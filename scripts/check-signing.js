const filled = /\S/
const guid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const required = {
  darwin: {
    MAC_CERT: filled,
    MAC_PASSWORD: filled,
    APPLE_ID: /^\S+@\S+$/,
    APPLE_APP_SPECIFIC_PASSWORD: filled,
    APPLE_TEAM_ID: /^[A-Z0-9]{10}$/
  },
  linux: {
    LINUX_GPG_KEY: /-----BEGIN PGP PRIVATE KEY BLOCK-----/,
    LINUX_GPG_PASSPHRASE: filled
  },
  win32: {
    AZURE_SIGNING_ENDPOINT: /^https:\/\/[a-z0-9-]+\.codesigning\.azure\.net\/?$/,
    AZURE_SIGNING_ACCOUNT: filled,
    AZURE_CERTIFICATE_PROFILE: filled,
    AZURE_CLIENT_ID: guid,
    AZURE_TENANT_ID: guid,
    AZURE_SUBSCRIPTION_ID: guid,
    AZURE_SIGNER_NAME: filled
  }
}

// Report names only. Values may be secrets.
function problems(platform, env) {
  if (!required[platform]) throw new Error(`Signing is not supported on ${platform}`)
  return Object.entries(required[platform]).flatMap(([name, format]) => {
    const value = env[name] || ''
    if (!filled.test(value)) return [`${name} is missing`]
    return format.test(value) ? [] : [`${name} is malformed`]
  })
}

if (require.main === module) {
  const found = problems(process.platform, process.env)
  for (const problem of found) console.error(`::error::${problem}. See docs/SIGNING.md`)
  if (found.length) process.exit(1)
  console.log('Signing settings are present')
}
module.exports = { problems, required }
