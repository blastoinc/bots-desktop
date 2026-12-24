const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { switchOrigin } = require('./security')

const apps = {
  'command-center': ['Command Center', 'blasto-command-center://'],
  core: ['Blasto Core', null],
  vibe: ['Blasto Vibe', 'blasto-vibe://'],
  pulse: ['Blasto Pulse', 'blasto-pulse://'],
  bots: ['Blasto Bots', 'blasto-bots://'],
  admin: ['Blasto Admin', null]
}

function valid(row) {
  if (typeof row?.id !== 'string' || !Object.hasOwn(apps, row.id)) return false
  const [name, scheme] = apps[row.id]
  return Object.keys(row).length === 6 && row.name === name && row.icon_key === row.id &&
    row.uri_scheme === scheme && typeof row.sso_handoff === 'boolean' && !!switchOrigin(row.web_url)
}

function parsePayload(body) {
  const data = body?.switcher
  if (body?.api_version !== '1' || data?.current_app !== 'bots' || Object.keys(data).length !== 3 ||
      !Number.isSafeInteger(data.revision) || data.revision < 0) return null
  const rows = data.entitled_apps
  if (!Array.isArray(rows) || rows.length > 6 || !rows.every(valid) ||
      new Set(rows.map(row => row.id)).size !== rows.length) return null
  return data
}

async function installed(app, scheme, platform = process.platform, run = promisify(execFile)) {
  if (platform === 'linux') {
    const type = 'x-scheme-handler/' + scheme.slice(0, -3)
    const { stdout } = await run('xdg-mime', ['query', 'default', type], { timeout: 2500 })
    return !!stdout.trim()
  }
  if (platform === 'win32') return !!(await app.getApplicationInfoForProtocol(scheme)).path
  return platform === 'darwin' && !!app.getApplicationNameForProtocol(scheme)
}

async function handoff(row, probe, open, current, browser = false) {
  if (!valid(row) || row.id === 'bots' || !current()) return false
  if (!browser && row.uri_scheme) {
    try {
      if (await probe(row.uri_scheme) && current()) {
        await open(row.uri_scheme + 'open?origin=' + encodeURIComponent(row.web_url))
        return true
      }
    } catch {}
  }
  if (!current()) return false
  try {
    await open(row.web_url)
    return true
  } catch { return false }
}

// One active workspace session. Invalidation also revokes pending fetches and OS probes.
function createSwitcher(origin, request, changed, now = Date.now) {
  let cache, source, last, account, suspended = false, generation = 0
  const rows = () => source === origin() && !suspended ? cache?.entitled_apps || [] : []
  function clear(block = suspended && source === origin()) {
    generation++
    cache = account = null
    last = now()
    source = origin()
    suspended = block
    changed()
  }
  async function refresh(reason, revision) {
    const target = origin()
    if (target !== source) {
      clear(false)
      last = null
    }
    if (!target) return
    if (reason === 'focus' && last != null && now() - last < 60000) return
    if (reason === 'revision' && (!Number.isSafeInteger(revision) || revision <= (cache?.revision ?? -1))) return
    last = now()
    const ticket = ++generation
    const stale = () => ticket !== generation || target !== origin()
    for (const path of ['/api/entitlements', '/api/app-switcher']) {
      let response
      try {
        response = await request(target + path, {
          credentials: 'include', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(7000)
        })
      } catch { return }
      if (stale()) return
      if (response.status === 402) return clear(true)
      if (response.status >= 500) return
      if ([404, 405].includes(response.status) && path === '/api/entitlements') continue
      if (!response.ok) return clear(suspended)
      const body = await response.json().catch(() => null)
      if (stale()) return
      if (path === '/api/entitlements' && !body?.switcher) continue
      const next = parsePayload(body)
      if (!next) return clear(suspended)
      const identity = JSON.stringify([body.tenant_id, body.user_sub])
      if (cache && account === identity && next.revision < cache.revision) return
      account = identity
      cache = next
      suspended = false
      changed()
      return
    }
  }
  function launch(id, probe, open, browser) {
    const row = rows().find(item => item.id === id)
    return handoff(row, probe, open, () => rows().length > 1 && rows().includes(row), browser)
  }
  return { rows, clear, refresh, launch, suspended: () => suspended && source === origin() }
}
module.exports = { parsePayload, createSwitcher, installed, handoff }
