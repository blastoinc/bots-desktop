const filled = /\S/
const guid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const required = {
  darwin: {
    MACOS_CERTIFICATE_P12: filled,
    MACOS_CERTIFICATE_PASSWORD: filled,
    APPLE_API_KEY_P8: /-----BEGIN (?:EC )?PRIVATE KEY-----/,
    APPLE_API_KEY_ID: /^[A-Z0-9]{10}$/,
    APPLE_API_ISSUER_ID: guid,
    APPLE_TEAM_ID: /^[A-Z0-9]{10}$/
  },
  linux: {
    LINUX_GPG_PRIVATE_KEY: /-----BEGIN PGP PRIVATE KEY BLOCK-----/,
    LINUX_GPG_PASSPHRASE: filled,
    LINUX_GPG_FINGERPRINT: /^[0-9A-F]{40}$/
  },
  win32: {
    AZURE_SIGNING_ENDPOINT: /^https:\/\/[a-z0-9-]+\.codesigning\.azure\.net\/?$/,
    AZURE_SIGNING_ACCOUNT: filled,
    AZURE_CERTIFICATE_PROFILE: filled,
    AZURE_CLIENT_ID: guid,
    AZURE_TENANT_ID: guid,
    AZURE_SUBSCRIPTION_ID: guid
  }
}

function normalize(name, value) {
  return name === 'LINUX_GPG_FINGERPRINT' ? value.replace(/\s+/g, '').toUpperCase() : value
}

// Report names only. Values may be secrets.
function problems(platform, env) {
  if (!required[platform]) throw new Error(`Signing is not supported on ${platform}`)
  return Object.entries(required[platform]).flatMap(([name, format]) => {
    const value = env[name] || ''
    if (!filled.test(value)) return [`${name} is missing`]
    return format.test(normalize(name, value)) ? [] : [`${name} is malformed`]
  })
}

if (require.main === module) {
  const found = problems(process.platform, process.env)
  for (const problem of found) console.error(`::error::${problem}. See docs/CODE_SIGNING.md`)
  if (found.length) process.exit(1)
  console.log('Signing settings are present')
}
module.exports = { problems, required }
