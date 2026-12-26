const fs = require('node:fs')
const { workspace, workspaceOrigin, normalizeBlastoUrl } = require('./security')
const { choose: themePreference } = require('../shared/theme')
const clientId = 'bots-desktop'
const choose = (value, options) => options.includes(value) ? value : options[0]

function migrate(raw) {
  const data = raw && typeof raw === 'object' ? raw : {}
  if (data.version > 2) throw new Error('Unsupported settings version')
  const url = normalizeBlastoUrl(data.workspaceUrl ?? data.serverUrl) ||
    workspaceOrigin(data.workspaceUrl ?? data.serverUrl)
  const lastBlastoUrl = normalizeBlastoUrl(data.lastBlastoUrl) || url
  const recent = Array.isArray(data.recentWorkspaces) ? data.recentWorkspaces : []
  const bounds = data.bounds ?? data.windowBounds
  const valid = bounds && ['width', 'height', 'x', 'y'].every(k =>
    Number.isInteger(bounds[k]) && Math.abs(bounds[k]) < 100000) && bounds.width >= 640 && bounds.height >= 480
  return {
    version: 2, workspaceUrl: url || null, lastBlastoUrl: lastBlastoUrl || null,
    configured: !!url && (data.configured ?? true) === true,
    // Optional Core sign-in settings. Without coreOrigin the workspace names its Core.
    coreOrigin: workspace(data.coreOrigin),
    ssoClientId: typeof data.ssoClientId === 'string' && /^[A-Za-z0-9][\w.-]{0,99}$/.test(data.ssoClientId)
      ? data.ssoClientId : clientId,
    language: choose(data.language, ['auto', 'en', 'es']),
    theme: themePreference(data.theme_preference ?? data.theme),
    theme_preference: themePreference(data.theme_preference ?? data.theme),
    recentWorkspaces: [...new Set(recent.map(value => normalizeBlastoUrl(value) || workspaceOrigin(value)).filter(Boolean))].slice(0, 6),
    bounds: valid ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : null,
    started: Number.isSafeInteger(data.started) ? data.started : null,
    crashes: Number.isInteger(data.crashes) && data.crashes > 0 ? data.crashes : 0
  }
}

function startup(state, now = Date.now()) {
  const rapid = state.started !== null && now >= state.started && now - state.started < 30000
  const crashes = rapid ? state.crashes + 1 : 0
  return { crashes, started: now, safe: crashes >= 3 }
}

function createStore(file) {
  let raw
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) }
  catch (error) {
    if (error instanceof SyntaxError) fs.renameSync(file, file + '.broken-' + Date.now())
    else if (error.code !== 'ENOENT') throw error
  }
  let state = migrate(raw)
  function save(patch, reset = false) {
    const incoming = reset ? {} : { ...state, ...patch }
    // Keep the additive theme alias aligned when only one field is patched.
    if (patch && Object.hasOwn(patch, 'theme') && !Object.hasOwn(patch, 'theme_preference')) {
      incoming.theme_preference = patch.theme
    }
    if (patch && Object.hasOwn(patch, 'theme_preference') && !Object.hasOwn(patch, 'theme')) {
      incoming.theme = patch.theme_preference
    }
    const next = migrate(incoming)
    fs.writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600, flush: true })
    fs.renameSync(file + '.tmp', file)
    state = next
  }
  return { read: () => state, save, reset: () => save({}, true) }
}

/** Keeps the Core session encrypted by the OS. Without OS encryption it lasts until the app quits. */
function createVault(file, safeStorage, platform = process.platform) {
  const secure = () => safeStorage.isEncryptionAvailable() &&
    (platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  function read() {
    try {
      const data = fs.readFileSync(file)
      return secure() ? JSON.parse(safeStorage.decryptString(data)) : null
    } catch { return null }
  }
  function save(value) {
    try {
      if (!value || !secure()) return fs.rmSync(file, { force: true })
      fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600, flush: true })
      fs.renameSync(file + '.tmp', file)
    } catch (error) { console.error('Core session not saved', error.code) }
  }
  return { read, save }
}
module.exports = { migrate, startup, createStore, createVault }
