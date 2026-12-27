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

test('accounts from other Blasto apps survive a change made in Bots', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-accounts-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'shared-accounts.json')
  const store = createSharedAccounts(file)
  const other = createSharedAccounts(file)
  const input = (email, tokens) => ({ baseUrl: 'https://bots.tenant.test', coreUrl: 'https://core.tenant.test', email, tokens })
  const ada = store.upsert(input('ada@tenant.test', { accessToken: 'one', refreshToken: 'refresh-one', idToken: 'id-one' }))
  // A second app that started earlier still keeps what the first one saved.
  other.upsert(input('grace@tenant.test', { accessToken: 'two' }))
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(disk.accounts.length, 2)
  // Node keeps a cookie instead of an access token, and any app may add fields of its own.
  const node = { id: 'https://core.tenant.test|ada@tenant.test', baseUrl: 'https://core.tenant.test', tokens: { sessionCookie: 'enc:v1:a:b:c' } }
  disk.accounts.find(account => account.id === ada.id).surface = 'desktop'
  disk.accounts.push(node)
  disk.activeAccountId = node.id
  fs.writeFileSync(file, JSON.stringify(disk))
  store.upsert(input('grace@tenant.test', { accessToken: 'three' }), false)
  let saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(saved.accounts.find(account => account.id === node.id), node)
  assert.equal(saved.accounts.find(account => account.id === ada.id).surface, 'desktop')
  assert.equal(saved.activeAccountId, node.id)
  store.activate(ada.id)
  saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(saved.activeAccountId, ada.id)
  assert.equal(saved.accounts.length, 3)
  // Tokens of a new session never stay beside those of the old one.
  const renewed = store.upsert(input('ada@tenant.test', { accessToken: 'four' }))
  assert.equal(renewed.tokens.refreshToken, null)
  assert.equal(renewed.tokens.idToken, undefined)
})

test('Bots waits for the shared account lock and clears one left by a stopped app', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-accounts-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'shared-accounts.json')
  const store = createSharedAccounts(file)
  fs.writeFileSync(file + '.lock', '')
  const old = new Date(Date.now() - 60000)
  fs.utimesSync(file + '.lock', old, old)
  const input = { baseUrl: 'https://bots.tenant.test', coreUrl: 'https://core.tenant.test', email: 'ada@tenant.test', tokens: { accessToken: 'one' } }
  assert.equal(store.upsert(input).email, 'ada@tenant.test')
  assert.equal(fs.existsSync(file + '.lock'), false)
})

test('a key file that another app is still writing is waited for, but not one it abandoned', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-accounts-'))
  const file = path.join(dir, 'shared-accounts.json'), keyFile = path.join(dir, 'shared-accounts.key')
  const account = {
    baseUrl: 'https://one.example.test', coreUrl: 'https://core.example.test', email: 'ada@example.test', sub: 'ada',
    subject: 'ada', id: 'https://one.example.test|ada@example.test', tokens: { accessToken: 'one', refreshToken: 'two', expiresAt: Date.now() }
  }
  const key = require('node:crypto').randomBytes(32)
  fs.writeFileSync(keyFile, '')
  const writer = require('node:child_process').spawn(process.execPath,
    ['-e', "setTimeout(() => require('node:fs').writeFileSync(process.argv[1], Buffer.from(process.argv[2], 'hex')), 100)",
      keyFile, key.toString('hex')])
  t.after(() => writer.kill())
  createSharedAccounts(file).upsert(account)
  assert.deepEqual(fs.readFileSync(keyFile), key)
  assert.equal(createSharedAccounts(file).active().tokens.accessToken, 'one')
  fs.writeFileSync(keyFile, '')
  const old = new Date(Date.now() - 60000)
  fs.utimesSync(keyFile, old, old)
  const started = Date.now()
  assert.throws(() => createSharedAccounts(file).upsert(account))
  assert.ok(Date.now() - started < 4000)
})

test('tokens renewed for an account that is no longer open are saved without opening it', t => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-accounts-')), 'shared-accounts.json')
  const store = createSharedAccounts(file)
  const make = name => ({
    id: 'https://one.example.test|' + name, baseUrl: 'https://one.example.test', coreUrl: 'https://core.example.test', email: name,
    displayName: name, avatarUrl: '', sub: name, subject: name, clientId: 'first-app',
    tokens: { accessToken: name + '-access', refreshToken: name + '-refresh', expiresAt: 1000 }
  })
  store.upsert(make('ada@example.test'))
  store.upsert(make('bob@example.test'))
  const read = () => {
    const fresh = createSharedAccounts(file)
    return [fresh.active().email, fresh.find({ workspace: 'https://one.example.test', issuer: 'https://core.example.test', sub: 'ada@example.test' }) || undefined]
  }
  const renewed = { access: 'new', refresh: 'next', idToken: 'id', expires: Date.now() + 300000, clientId: 'second-app' }
  store.renew('unknown', renewed)
  store.renew(null, renewed)
  assert.equal(read()[1].tokens.accessToken, 'ada@example.test-access')
  store.renew('ada@example.test-refresh', renewed)
  const [active, ada] = read()
  assert.equal(active, 'bob@example.test')
  assert.deepEqual([ada.tokens.accessToken, ada.tokens.refreshToken, ada.tokens.idToken, ada.clientId], ['new', 'next', 'id', 'second-app'])
  // Newer tokens and a removed account both stay as they are.
  store.renew('ada@example.test-refresh', { ...renewed, access: 'late' })
  assert.equal(read()[1].tokens.accessToken, 'new')
  store.remove(ada.id)
  store.renew('next', renewed)
  assert.equal(read()[1], undefined)
})
