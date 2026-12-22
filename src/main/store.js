const fs = require('node:fs')
const { workspace } = require('./security')
const defaults = 'https://bots.blasto.dev'
const choose = (value, options) => options.includes(value) ? value : options[0]

function migrate(raw) {
  const data = raw && typeof raw === 'object' ? raw : {}
  if (data.version > 2) throw new Error('Unsupported settings version')
  const url = workspace(data.workspaceUrl ?? data.serverUrl)
  const recent = Array.isArray(data.recentWorkspaces) ? data.recentWorkspaces : []
  const bounds = data.bounds ?? data.windowBounds
  const valid = bounds && ['width', 'height', 'x', 'y'].every(k =>
    Number.isInteger(bounds[k]) && Math.abs(bounds[k]) < 100000) && bounds.width >= 640 && bounds.height >= 480
  return {
    version: 2, workspaceUrl: url || defaults,
    configured: !!url && (data.configured ?? true) === true,
    language: choose(data.language, ['auto', 'en', 'es']),
    theme: choose(data.theme, ['system', 'light', 'dark']),
    recentWorkspaces: [...new Set(recent.map(workspace).filter(Boolean))].slice(0, 6),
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
    const next = migrate(reset ? {} : { ...state, ...patch })
    fs.writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600, flush: true })
    fs.renameSync(file + '.tmp', file)
    state = next
  }
  return { read: () => state, save, reset: () => save({}, true) }
}
module.exports = { migrate, startup, createStore }
