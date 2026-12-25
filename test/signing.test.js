const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { problems, required } = require('../scripts/check-signing')
const { prepare } = require('../scripts/prepare-macos-signing')
const { pinWindowsPublisher } = require('../scripts/pin-windows-publisher')
const { refreshDiskImageMetadata } = require('../scripts/staple-macos')
const { signPackages, PUBLIC_KEY, SUMS } = require('../scripts/sign-linux')

const id = '00000000-0000-4000-8000-000000000000'
const fingerprint = 'A'.repeat(40)
const valid = {
  darwin: {
    MACOS_CERTIFICATE_P12: 'cert', MACOS_CERTIFICATE_PASSWORD: 'password',
    APPLE_API_KEY_P8: '-----BEGIN PRIVATE KEY-----', APPLE_API_KEY_ID: 'ABCDE12345',
    APPLE_API_ISSUER_ID: id, APPLE_TEAM_ID: 'ABCDE12345'
  },
  linux: {
    LINUX_GPG_PRIVATE_KEY: '-----BEGIN PGP PRIVATE KEY BLOCK-----',
    LINUX_GPG_PASSPHRASE: 'passphrase', LINUX_GPG_FINGERPRINT: fingerprint
  },
  win32: {
    AZURE_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net', AZURE_SIGNING_ACCOUNT: 'account',
    AZURE_CERTIFICATE_PROFILE: 'profile', AZURE_CLIENT_ID: id, AZURE_TENANT_ID: id,
    AZURE_SUBSCRIPTION_ID: id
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
    darwin: { APPLE_API_KEY_P8: 'not-a-key', APPLE_API_KEY_ID: 'short', APPLE_API_ISSUER_ID: 'issuer', APPLE_TEAM_ID: 'short' },
    linux: { LINUX_GPG_PRIVATE_KEY: '-----BEGIN PGP PUBLIC KEY BLOCK-----', LINUX_GPG_FINGERPRINT: 'abcd' },
    win32: { AZURE_SIGNING_ENDPOINT: 'http://eus.codesigning.azure.net', AZURE_CLIENT_ID: 'client' }
  }
  for (const [platform, values] of Object.entries(malformed)) {
    assert.deepEqual(problems(platform, { ...valid[platform], ...values }),
      Object.keys(values).map(name => `${name} is malformed`))
  }
  assert.deepEqual(problems('linux', { ...valid.linux, LINUX_GPG_FINGERPRINT: fingerprint.toLowerCase() }), [])
  assert.deepEqual(problems('win32', valid.win32), [])
  assert.deepEqual(problems('win32', { ...valid.win32, AZURE_SIGNER_NAME: 'Blasto Inc' }), [])
})
test('macOS notarization writes the API key for notarytool', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-mac-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const key = prepare({ APPLE_API_KEY_P8: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n' }, dir)
  assert.equal(key, path.join(dir, 'apple-api-key.p8'))
  assert.equal(fs.readFileSync(key, 'utf8'), '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n')
})
test('Windows prepackaged update metadata keeps the verified publisher', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-win-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'resources'))
  const file = path.join(dir, 'resources', 'app-update.yml')
  fs.writeFileSync(file, 'provider: github\nowner: blastoinc\nrepo: bots-desktop\n')
  pinWindowsPublisher(dir, 'Blasto Inc')
  assert.match(fs.readFileSync(file, 'utf8'), /publisherName:\n  - "Blasto Inc"/)
  pinWindowsPublisher(dir, 'Blasto Inc')
  assert.equal(fs.readFileSync(file, 'utf8').match(/publisherName:/g).length, 1)
})
test('macOS update metadata follows stapled disk images', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-dmg-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dmg = path.join(dir, 'Blasto-Bots-Desktop-1.0.0-mac-arm64.dmg')
  fs.writeFileSync(dmg, 'disk-image')
  fs.writeFileSync(path.join(dir, 'latest-mac.yml'), [
    'version: 1.0.0',
    'files:',
    '  - url: Blasto-Bots-Desktop-1.0.0-mac-arm64.dmg',
    '    sha512: old',
    '    size: 1',
    'path: Blasto-Bots-Desktop-1.0.0-mac-arm64.dmg',
    'sha512: old',
    ''
  ].join('\n'))
  await refreshDiskImageMetadata(dir, [dmg])
  const updated = fs.readFileSync(path.join(dir, 'latest-mac.yml'), 'utf8')
  assert.doesNotMatch(updated, /sha512: old/)
  assert.match(updated, /size: 10/)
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
  const pinned = gpg('owner', ['--with-colons', '--list-keys']).split('\n').find(line => line.startsWith('fpr:')).split(':')[9]

  const dist = path.join(root, 'dist')
  fs.mkdirSync(dist)
  fs.writeFileSync(path.join(dist, 'app.AppImage'), 'appimage')
  assert.throws(() => signPackages(dist, key, 'passphrase', pinned), /No \.deb package/)
  fs.writeFileSync(path.join(dist, 'app.deb'), 'deb')
  assert.throws(() => signPackages(dist, key, 'wrong', pinned))
  assert.throws(() => signPackages(dist, key, 'passphrase', '0'.repeat(40)), /does not match LINUX_GPG_FINGERPRINT/)
  assert.throws(() => signPackages(dist, key, 'passphrase', pinned.slice(24)), /40-character fingerprint/)
  const { packages } = signPackages(dist, key, 'passphrase', pinned)
  assert.equal(packages.length, 2)
  assert.equal(PUBLIC_KEY, 'blasto-release-key.asc')
  assert.match(fs.readFileSync(path.join(dist, SUMS), 'utf8'), /app\.AppImage/)
  assert.match(fs.readFileSync(path.join(dist, SUMS), 'utf8'), /app\.deb/)

  gpg('user', ['--import', path.join(dist, PUBLIC_KEY)])
  for (const file of [...packages, path.join(dist, SUMS)]) {
    gpg('user', ['--verify', `${file}.asc`, file])
    fs.appendFileSync(file, 'tampered')
    assert.throws(() => gpg('user', ['--verify', `${file}.asc`, file]))
  }
})
