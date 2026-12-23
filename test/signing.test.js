const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { problems, required } = require('../scripts/check-signing')
const { signPackages, PUBLIC_KEY } = require('../scripts/sign-linux')

const id = '00000000-0000-4000-8000-000000000000'
const valid = {
  darwin: {
    MAC_CERT: 'cert', MAC_PASSWORD: 'password', APPLE_ID: 'release@blasto.dev',
    APPLE_APP_SPECIFIC_PASSWORD: 'app-password', APPLE_TEAM_ID: 'ABCDE12345'
  },
  linux: { LINUX_GPG_KEY: '-----BEGIN PGP PRIVATE KEY BLOCK-----', LINUX_GPG_PASSPHRASE: 'passphrase' },
  win32: {
    AZURE_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net', AZURE_SIGNING_ACCOUNT: 'account',
    AZURE_CERTIFICATE_PROFILE: 'profile', AZURE_CLIENT_ID: id, AZURE_TENANT_ID: id,
    AZURE_SUBSCRIPTION_ID: id, AZURE_SIGNER_NAME: 'Blasto Inc'
  }
}

test('signing requires every credential for its platform', () => {
  for (const platform of Object.keys(required)) {
    assert.deepEqual(problems(platform, valid[platform]), [])
    assert.deepEqual(problems(platform, {}), Object.keys(required[platform]).map(name => `${name} is missing`))
    for (const name of Object.keys(required[platform])) {
      assert.deepEqual(problems(platform, { ...valid[platform], [name]: ' ' }), [`${name} is missing`])
    }
  }
})
test('malformed signing settings are reported without their values', () => {
  const malformed = {
    darwin: { APPLE_TEAM_ID: 'Blasto Inc' },
    linux: { LINUX_GPG_KEY: '-----BEGIN PGP PUBLIC KEY BLOCK-----' },
    win32: { AZURE_SIGNING_ENDPOINT: 'http://eus.codesigning.azure.net', AZURE_CLIENT_ID: 'client' }
  }
  for (const [platform, values] of Object.entries(malformed)) {
    assert.deepEqual(problems(platform, { ...valid[platform], ...values }),
      Object.keys(values).map(name => `${name} is malformed`))
  }
})
test('Linux signatures verify with the exported public key', { skip: process.platform !== 'linux' }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-sign-'))
  const gpg = (home, args, input) => {
    fs.mkdirSync(path.join(root, home), { recursive: true, mode: 0o700 })
    return execFileSync('gpg', ['--homedir', path.join(root, home), '--batch', '--no-tty', ...args], {
      input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore']
    })
  }
  t.after(() => {
    for (const home of ['owner', 'user']) {
      execFileSync('gpgconf', ['--homedir', path.join(root, home), '--kill', 'all'], { stdio: 'ignore' })
    }
    fs.rmSync(root, { recursive: true, force: true })
  })
  const unlock = ['--pinentry-mode', 'loopback', '--passphrase-fd', '0']
  gpg('owner', [...unlock, '--quick-generate-key', 'Test <test@blasto.dev>', 'ed25519', 'sign', '1d'], 'passphrase')
  const key = gpg('owner', [...unlock, '--armor', '--export-secret-keys'], 'passphrase')

  const dist = path.join(root, 'dist')
  fs.mkdirSync(dist)
  fs.writeFileSync(path.join(dist, 'app.AppImage'), 'appimage')
  assert.throws(() => signPackages(dist, key, 'passphrase'), /No \.deb package/)
  fs.writeFileSync(path.join(dist, 'app.deb'), 'deb')
  assert.throws(() => signPackages(dist, key, 'wrong'))
  const { packages } = signPackages(dist, key, 'passphrase')
  assert.equal(packages.length, 2)

  gpg('user', ['--import', path.join(dist, PUBLIC_KEY)])
  for (const file of packages) {
    gpg('user', ['--verify', `${file}.asc`, file])
    fs.appendFileSync(file, 'tampered')
    assert.throws(() => gpg('user', ['--verify', `${file}.asc`, file]))
  }
})
