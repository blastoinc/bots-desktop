const { svg } = require('../shared/qrcode')
const { discoverCore } = require('./sso')
const { workspace, trusted, normalizeBlastoUrl } = require('./security')

const createPath = '/api/auth/qr/create'
const statusPath = '/api/auth/qr/status'
const createRoute = 'POST /api/auth/qr/create'
const statusRoute = 'GET /api/auth/qr/status'
const tokenPattern = /^[!-~]{1,16384}$/
const idPattern = /^[A-Za-z0-9._~-]{1,256}$/

function encodedCore(coreUrl) {
  return encodeURIComponent(coreUrl)
}

function approvePayload(coreUrl, challengeId) {
  return `blasto://qr-login?v=1&core=${encodedCore(coreUrl)}&mode=approve&challenge=${encodeURIComponent(challengeId)}`
}

function linkPayload(coreUrl, code) {
  return `blasto://qr-login?v=1&core=${encodedCore(coreUrl)}&mode=link&code=${encodeURIComponent(code)}`
}

function pick(data, names) {
  for (const name of names) {
    const value = data?.[name]
    if (typeof value === 'string' && value) return value
  }
  return null
}

function expiry(data) {
  if (Number.isFinite(data?.expiresAt)) return data.expiresAt
  if (Number.isFinite(data?.expires_at)) return data.expires_at > 1e12 ? data.expires_at : data.expires_at * 1000
  const seconds = data?.expiresIn ?? data?.expires_in
  return Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 120) * 1000
}

function jsonRequest(net, timeout = 10000) {
  return (url, { method = 'GET', body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const request = net.request({
      url, method, redirect: 'manual', credentials: 'omit', cache: 'no-store'
    })
    const timer = setTimeout(() => request.abort(), timeout)
    const settle = (done, value) => { clearTimeout(timer); done(value) }
    const fail = error => settle(reject, error || new Error('Request ended early'))
    request.on('error', fail)
    request.on('abort', () => fail())
    request.on('redirect', (status, _method, location) => settle(resolve, { status, location, data: null }))
    request.on('response', response => {
      const chunks = []
      let size = 0
      response.on('error', fail)
      response.on('aborted', () => fail())
      response.on('data', chunk => {
        size += chunk.length
        if (size > 262144) request.abort()
        else chunks.push(chunk)
      })
      response.on('end', () => {
        let data = null
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {}
        settle(resolve, { status: response.statusCode, location: null, data })
      })
    })
    request.setHeader('Accept', 'application/json')
    for (const [name, value] of Object.entries(headers)) request.setHeader(name, value)
    if (!body) return request.end()
    request.setHeader('Content-Type', 'application/json')
    request.end(JSON.stringify(body))
  })
}

async function resolveCore(target, request, pinned = null) {
  const origin = normalizeBlastoUrl(target)
  if (!origin) return null
  const discovered = await discoverCore(origin, request, pinned).catch(() => null)
  if (discovered) return { workspace: origin, coreUrl: discovered.issuer, provider: discovered }
  const { data } = await request(origin + '/.well-known/openid-configuration').catch(() => ({ data: null }))
  if (data?.issuer === origin && trusted(data.authorization_endpoint, origin) && trusted(data.token_endpoint, origin)) {
    return {
      workspace: origin, coreUrl: origin,
      provider: {
        issuer: origin, authorizeUrl: data.authorization_endpoint, tokenUrl: data.token_endpoint,
        logoutUrl: trusted(data.end_session_endpoint, origin) ? data.end_session_endpoint : null
      }
    }
  }
  return null
}

function createQrAuth({ request, json }) {
  async function create(coreUrl, mode, accessToken) {
    if (!workspace(coreUrl) && !normalizeBlastoUrl(coreUrl)) throw new Error('Invalid Core URL')
    const origin = workspace(coreUrl) || normalizeBlastoUrl(coreUrl)
    const headers = accessToken ? { Authorization: 'Bearer ' + accessToken } : {}
    const { status, data } = await json(origin + createPath, { method: 'POST', body: { mode }, headers })
    if (status !== 200 || !data) throw new Error('QR create failed')
    const challengeId = pick(data, ['challengeId', 'challenge_id', 'challenge'])
    const pollToken = pick(data, ['pollToken', 'poll_token'])
    const code = pick(data, ['code', 'linkCode', 'link_code'])
    if (mode === 'approve' && (!idPattern.test(challengeId || '') || !tokenPattern.test(pollToken || ''))) {
      throw new Error('Invalid approve challenge')
    }
    if (mode === 'link' && !idPattern.test(code || '')) throw new Error('Invalid link code')
    if (mode === 'link' && challengeId && !idPattern.test(challengeId)) throw new Error('Invalid link challenge')
    const payload = mode === 'approve' ? approvePayload(origin, challengeId) : linkPayload(origin, code)
    return {
      mode, coreUrl: origin, challengeId, pollToken, code, payload, svg: svg(payload), expiresAt: expiry(data)
    }
  }

  async function status(coreUrl, challengeId, pollToken) {
    const origin = workspace(coreUrl) || normalizeBlastoUrl(coreUrl)
    if (!origin || !idPattern.test(challengeId) || !tokenPattern.test(pollToken)) throw new Error('Invalid QR poll')
    const url = origin + statusPath + '?challengeId=' + encodeURIComponent(challengeId)
    const { status: http, data } = await json(url, { headers: { 'X-QR-Poll-Token': pollToken } })
    if (http !== 200 || !data) throw new Error('QR status failed')
    return data
  }

  function sessionFromStatus(data, { workspace: baseUrl, coreUrl, clientId, tokenUrl, logoutUrl }) {
    const access = pick(data, ['access_token', 'accessToken']) || pick(data.tokens, ['access_token', 'accessToken'])
    if (!tokenPattern.test(access || '')) return null
    const refresh = pick(data, ['refresh_token', 'refreshToken']) || pick(data.tokens, ['refresh_token', 'refreshToken'])
    const idToken = pick(data, ['id_token', 'idToken']) || pick(data.tokens, ['id_token', 'idToken'])
    const email = pick(data, ['email']) || pick(data.user, ['email']) || pick(data, ['sub']) || 'qr-user'
    const displayName = pick(data, ['name', 'displayName']) || pick(data.user, ['name']) || email
    const avatarUrl = pick(data, ['picture', 'avatarUrl']) || pick(data.user, ['picture'])
    const sub = pick(data, ['sub']) || pick(data.user, ['sub']) || email
    const seconds = data.expires_in ?? data.expiresIn
    return {
      workspace: normalizeBlastoUrl(data.workspace || data.baseUrl || data.workspaceUrl) || baseUrl,
      issuer: coreUrl, clientId, tokenUrl, logoutUrl, sub, email, displayName, avatarUrl,
      access, refresh: tokenPattern.test(refresh || '') ? refresh : null,
      idToken: tokenPattern.test(idToken || '') ? idToken : access,
      expires: Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 300) * 1000
    }
  }

  return { create, status, sessionFromStatus, resolve: (target, pinned) => resolveCore(target, request, pinned) }
}

module.exports = { createPath, statusPath, createRoute, statusRoute, approvePayload, linkPayload, jsonRequest, resolveCore, createQrAuth }
