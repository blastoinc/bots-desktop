const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createSharedAccounts, sharedAccountsPath, accountId } = require('../src/main/accounts')
const { normalizeBlastoUrl } = require('../src/main/security')
const service = require('../spec/service.json')

test('shared account paths follow the OS Blasto directory and the test override', () => {
  const override = path.join('/tmp', 'custom.json')
  assert.equal(sharedAccountsPath({ BLASTO_SHARED_ACCOUNTS_PATH: override }), override)
  const darwinHome = path.join('/Users', 'chris')
  assert.equal(sharedAccountsPath({}, 'darwin', darwinHome),
    path.join(darwinHome, 'Library', 'Application Support', 'Blasto', 'shared-accounts.json'))
  const winHome = path.join('C:', 'Users', 'chris')
  const appData = path.join(winHome, 'AppData', 'Roaming')
  assert.equal(sharedAccountsPath({ APPDATA: appData }, 'win32', winHome),
    path.join(appData, 'Blasto', 'shared-accounts.json'))
  const linuxHome = path.join('/home', 'chris')
  const xdg = path.join('/tmp', 'xdg')
  assert.equal(sharedAccountsPath({ XDG_CONFIG_HOME: xdg }, 'linux', linuxHome),
    path.join(xdg, 'Blasto', 'shared-accounts.json'))
  assert.equal(sharedAccountsPath({}, 'linux', linuxHome),
    path.join(linuxHome, '.config', 'Blasto', 'shared-accounts.json'))
  assert.equal(service.webParity.sharedAccounts.schemaVersion, 1)
})

test('bare hosts become HTTPS and loopback HTTP stays explicit', () => {
  assert.equal(normalizeBlastoUrl('bots.tenant.test'), 'https://bots.tenant.test')
  assert.equal(normalizeBlastoUrl('https://bots.tenant.test/'), 'https://bots.tenant.test')
  assert.equal(normalizeBlastoUrl('http://localhost:3000'), 'http://localhost:3000')
  assert.equal(normalizeBlastoUrl('http://127.0.0.1'), 'http://127.0.0.1')
  for (const bad of ['', 'http://bots.tenant.test', 'https://bots.tenant.test/path', 'javascript:alert(1)']) {
    assert.equal(normalizeBlastoUrl(bad), null, bad)
  }
})

test('shared accounts encrypt tokens, persist schema v1 and switch the active account', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-accounts-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'shared-accounts.json')
  const store = createSharedAccounts(file)
  const first = store.upsert({
    baseUrl: 'bots.tenant.test', coreUrl: 'https://core.tenant.test', email: 'ada@tenant.test',
    displayName: 'Ada', tokens: { accessToken: 'access-one', refreshToken: 'refresh-one', expiresAt: Date.now() + 60000, idToken: 'id-one' }
  })
  const second = store.upsert({
    baseUrl: 'https://bots.other.test', coreUrl: 'https://core.other.test', email: 'grace@other.test',
    displayName: 'Grace', tokens: { accessToken: 'access-two', refreshToken: 'refresh-two', expiresAt: Date.now() + 60000 }
  })
  assert.equal(first.id, accountId('https://bots.tenant.test', 'ada@tenant.test'))
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(disk.schemaVersion, 1)
  assert.equal(disk.activeAccountId, second.id)
  assert.equal(disk.accounts.length, 2)
  assert.match(disk.accounts[0].tokens.accessToken, /^enc:v1:/)
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /access-one|refresh-one|id-one|access-two/)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    assert.equal(fs.statSync(path.join(dir, 'shared-accounts.key')).mode & 0o777, 0o600)
  }
  const reloaded = createSharedAccounts(file)
  assert.equal(reloaded.active().email, 'grace@other.test')
  assert.equal(reloaded.active().tokens.accessToken, 'access-two')
  reloaded.activate(first.id)
  assert.equal(createSharedAccounts(file).active().tokens.accessToken, 'access-one')
  reloaded.remove(first.id)
  assert.equal(reloaded.snapshot().accounts.length, 1)
  reloaded.clear()
  assert.equal(reloaded.snapshot().activeAccountId, null)
  assert.deepEqual(reloaded.snapshot().accounts, [])
})
