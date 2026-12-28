const { workspaceOrigin } = require('./security')
const supported = ['chat', 'ops', 'planning', 'context', 'collaboration'].map(name => 'bots.' + name + '.v1')

function summary(data) {
  const state = data?.state ?? data
  function count(value, rows, statuses) {
    if (Number.isSafeInteger(value) && value >= 0) return value
    // Rows without a status say nothing about how many are active.
    if (!Array.isArray(rows) || (rows.length && !rows.some(row => row?.status))) return null
    return rows.filter(row => statuses.includes(row?.status)).length
  }
  return {
    active: count(state?.activeBotCount, state?.bots, ['active', 'running', 'busy', 'online']),
    pending: count(state?.pendingApprovalCount, state?.approvals, ['pending', 'requested'])
  }
}
async function discover(origin, request = fetch) {
  if (!workspaceOrigin(origin)) throw new Error('Invalid workspace')
  async function probe(name) {
    try {
      const response = await request(new URL('/api/' + name, origin).href, {
        redirect: 'error', credentials: 'include', signal: AbortSignal.timeout(7000), cache: 'no-store'
      })
      if (!response.ok) return null
      const json = await response.json()
      return json && typeof json === 'object' ? json : null
    } catch { return null }
  }
  const [info, health, state] = await Promise.all(['capabilities', 'health', 'state'].map(probe))
  const list = info?.capabilities ?? info ?? []
  return {
    online: !!health && health.ok !== false && !['down', 'error', 'unhealthy'].includes(health.status),
    capabilities: supported.filter(key => Array.isArray(list) ? list.includes(key) : !!list[key]),
    ...summary(state)
  }
}
module.exports = { discover, supported, summary }
