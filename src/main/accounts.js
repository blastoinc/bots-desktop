const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')
const { normalizeBlastoUrl, workspace } = require('./security')

const schemaVersion = 1
const secretFields = ['accessToken', 'refreshToken', 'idToken', 'sessionCookie']
const tokenPattern = /^[!-~]{1,16384}$/
const emailPattern = /^[^\s@|]{1,320}$/

function sharedAccountsPath(env = process.env, platform = process.platform, home = os.homedir()) {
  if (typeof env.BLASTO_SHARED_ACCOUNTS_PATH === 'string' && env.BLASTO_SHARED_ACCOUNTS_PATH) {
    return env.BLASTO_SHARED_ACCOUNTS_PATH
  }
  if (platform === 'darwin') return path.join(home, 'Library/Application Support/Blasto/shared-accounts.json')
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData/Roaming'), 'Blasto/shared-accounts.json')
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Blasto/shared-accounts.json')
}

function sharedDir(file = sharedAccountsPath()) {
  return path.dirname(file)
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try { fs.chmodSync(dir, 0o700) } catch {}
}

function atomicWrite(file, data, mode = 0o600) {
  const tmp = file + '.' + randomBytes(8).toString('hex') + '.tmp'
  fs.writeFileSync(tmp, data, { mode, flag: 'wx' })
  try { fs.chmodSync(tmp, mode) } catch {}
  fs.renameSync(tmp, file)
  try { fs.chmodSync(file, mode) } catch {}
}

function loadKey(dir) {
  ensureDir(dir)
  const file = path.join(dir, 'shared-accounts.key')
  try {
    const key = fs.readFileSync(file)
    if (key.length === 32) return key
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const key = randomBytes(32)
  try {
    fs.writeFileSync(file, key, { mode: 0o600, flag: 'wx' })
    try { fs.chmodSync(file, 0o600) } catch {}
    return key
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const existing = fs.readFileSync(file)
    if (existing.length !== 32) throw new Error('Invalid shared accounts key')
    return existing
  }
}

function encrypt(key, value) {
  if (typeof value !== 'string' || !value) return value ?? null
  if (value.startsWith('enc:v1:')) return value
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return ['enc:v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ciphertext.toString('base64')].join(':')
}

function decrypt(key, value) {
  if (typeof value !== 'string' || !value) return null
  if (!value.startsWith('enc:v1:')) return tokenPattern.test(value) ? value : null
  const parts = value.split(':')
  if (parts.length !== 5) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[2], 'base64'))
    decipher.setAuthTag(Buffer.from(parts[3], 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(parts[4], 'base64')), decipher.final()]).toString('utf8')
  } catch { return null }
}

function text(value, max = 320) {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : null
}

function stamp(value) {
  if (Number.isFinite(value) && value > 0) return value
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

function accountId(baseUrl, emailOrSubject) {
  const origin = normalizeBlastoUrl(baseUrl)
  const identity = text(emailOrSubject)
  return origin && identity ? origin + '|' + identity : null
}

function emptyState() {
  return { schemaVersion, activeAccountId: null, accounts: [] }
}

function publicAccount(account) {
  if (!account) return null
  return {
    id: account.id, baseUrl: account.baseUrl, coreUrl: account.coreUrl, email: account.email,
    displayName: account.displayName, avatarUrl: account.avatarUrl, addedAt: account.addedAt, lastUsedAt: account.lastUsedAt
  }
}

function readAccount(raw, key) {
  if (!raw || typeof raw !== 'object') return null
  const baseUrl = normalizeBlastoUrl(raw.baseUrl)
  const coreUrl = workspace(raw.coreUrl) || normalizeBlastoUrl(raw.coreUrl)
  const email = text(raw.email)
  const subject = text(raw.sub) || email
  const id = text(raw.id, 700) || accountId(baseUrl, subject)
  if (!id || !baseUrl || !emailPattern.test(email || subject || '')) return null
  const tokens = raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {}
  const accessToken = decrypt(key, tokens.accessToken)
  const refreshToken = decrypt(key, tokens.refreshToken)
  const idToken = decrypt(key, tokens.idToken || raw.idToken)
  const sessionCookie = decrypt(key, tokens.sessionCookie || raw.sessionCookie)
  if (!accessToken) return null
  return {
    id, baseUrl, coreUrl: coreUrl || null, email: email || subject,
    displayName: text(raw.displayName, 200) || email || subject,
    avatarUrl: text(raw.avatarUrl, 2048),
    tokens: {
      accessToken, refreshToken, expiresAt: stamp(tokens.expiresAt) || 0,
      ...(idToken ? { idToken } : {}), ...(sessionCookie ? { sessionCookie } : {})
    },
    addedAt: stamp(raw.addedAt) || Date.now(),
    lastUsedAt: stamp(raw.lastUsedAt) || Date.now(),
    sub: text(raw.sub) || subject,
    clientId: text(raw.clientId, 100),
    tokenUrl: text(raw.tokenUrl, 2048),
    logoutUrl: text(raw.logoutUrl, 2048)
  }
}

function writeAccount(account, key) {
  const tokens = { expiresAt: account.tokens.expiresAt || 0 }
  for (const field of secretFields) {
    if (account.tokens[field]) tokens[field] = encrypt(key, account.tokens[field])
  }
  return {
    id: account.id, baseUrl: account.baseUrl, coreUrl: account.coreUrl, email: account.email,
    displayName: account.displayName, avatarUrl: account.avatarUrl || null, tokens,
    addedAt: account.addedAt, lastUsedAt: account.lastUsedAt,
    ...(account.sub ? { sub: account.sub } : {}),
    ...(account.clientId ? { clientId: account.clientId } : {}),
    ...(account.tokenUrl ? { tokenUrl: account.tokenUrl } : {}),
    ...(account.logoutUrl ? { logoutUrl: account.logoutUrl } : {})
  }
}

function createSharedAccounts(file = sharedAccountsPath()) {
  const dir = sharedDir(file)
  let key
  let state = emptyState()
  const listeners = new Set()

  function unlock() {
    key ??= loadKey(dir)
    return key
  }

  function persist() {
    ensureDir(dir)
    const payload = {
      schemaVersion, activeAccountId: state.activeAccountId,
      accounts: state.accounts.map(account => writeAccount(account, unlock()))
    }
    atomicWrite(file, JSON.stringify(payload))
  }

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw?.schemaVersion !== schemaVersion || !Array.isArray(raw.accounts)) {
        state = emptyState()
        return state
      }
      const accounts = raw.accounts.map(account => readAccount(account, unlock())).filter(Boolean)
      const active = accounts.some(account => account.id === raw.activeAccountId) ? raw.activeAccountId : null
      state = { schemaVersion, activeAccountId: active, accounts }
    } catch (error) {
      if (error.code !== 'ENOENT') state = emptyState()
      else state = emptyState()
    }
    return state
  }

  function notify() {
    for (const listener of listeners) listener(snapshot())
  }

  function snapshot() {
    return {
      schemaVersion, activeAccountId: state.activeAccountId,
      accounts: state.accounts.map(publicAccount)
    }
  }

  function active() {
    return state.accounts.find(account => account.id === state.activeAccountId) ||
      [...state.accounts].sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0] || null
  }

  function upsert(input, makeActive = true) {
    load()
    const now = Date.now()
    const email = text(input.email) || text(input.sub)
    const id = accountId(input.baseUrl, email)
    if (!id || !tokenPattern.test(input.tokens?.accessToken || '')) return null
    const previous = state.accounts.find(account => account.id === id)
    const next = {
      id, baseUrl: normalizeBlastoUrl(input.baseUrl), coreUrl: workspace(input.coreUrl) || normalizeBlastoUrl(input.coreUrl),
      email, displayName: text(input.displayName, 200) || email, avatarUrl: text(input.avatarUrl, 2048),
      tokens: {
        accessToken: input.tokens.accessToken,
        refreshToken: tokenPattern.test(input.tokens.refreshToken || '') ? input.tokens.refreshToken : previous?.tokens.refreshToken || null,
        expiresAt: stamp(input.tokens.expiresAt) || now + 300000,
        ...(tokenPattern.test(input.tokens.idToken || '') ? { idToken: input.tokens.idToken } : previous?.tokens.idToken ? { idToken: previous.tokens.idToken } : {}),
        ...(tokenPattern.test(input.tokens.sessionCookie || '') ? { sessionCookie: input.tokens.sessionCookie } : {})
      },
      addedAt: previous?.addedAt || now, lastUsedAt: now,
      sub: text(input.sub) || previous?.sub || email,
      clientId: text(input.clientId, 100) || previous?.clientId || null,
      tokenUrl: text(input.tokenUrl, 2048) || previous?.tokenUrl || null,
      logoutUrl: text(input.logoutUrl, 2048) || previous?.logoutUrl || null
    }
    state.accounts = [...state.accounts.filter(account => account.id !== id), next]
    if (makeActive) state.activeAccountId = id
    persist()
    notify()
    return next
  }

  function activate(id) {
    load()
    const account = state.accounts.find(item => item.id === id)
    if (!account) return null
    account.lastUsedAt = Date.now()
    state.activeAccountId = id
    persist()
    notify()
    return account
  }

  function remove(id) {
    load()
    state.accounts = state.accounts.filter(account => account.id !== id)
    if (state.activeAccountId === id) {
      const next = [...state.accounts].sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0]
      state.activeAccountId = next?.id || null
    }
    persist()
    notify()
    return active()
  }

  function clear() {
    state = emptyState()
    persist()
    notify()
  }

  function watch(listener) {
    listeners.add(listener)
    let timer
    const reload = () => {
      clearTimeout(timer)
      timer = setTimeout(() => { load(); listener(snapshot()) }, 50)
      timer.unref?.()
    }
    try {
      ensureDir(dir)
      fs.watch(dir, reload)
    } catch {}
    return () => listeners.delete(listener)
  }

  load()
  return { path: file, dir, load, snapshot, active, upsert, activate, remove, clear, watch, publicAccount }
}

module.exports = {
  schemaVersion, sharedAccountsPath, sharedDir, createSharedAccounts, encrypt, decrypt, accountId, publicAccount
}
