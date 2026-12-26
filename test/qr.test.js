const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { approvePayload, linkPayload, createQrAuth } = require('../src/main/qr')
const { matrix, svg } = require('../src/shared/qrcode')
const service = require('../spec/service.json')

test('canonical v1 QR payloads encode the self-hosted Core URL', () => {
  const core = 'https://core.tenant.test'
  assert.equal(
    approvePayload(core, 'chal-1'),
    'blasto://qr-login?v=1&core=' + encodeURIComponent(core) + '&mode=approve&challenge=chal-1'
  )
  assert.equal(
    linkPayload(core, 'link-9'),
    'blasto://qr-login?v=1&core=' + encodeURIComponent(core) + '&mode=link&code=link-9'
  )
  assert.equal(service.webParity.qrLogin.version, 1)
  assert.ok(service.webParity.webEndpoints.includes('/api/auth/qr/create'))
  assert.ok(service.webParity.webEndpoints.includes('/api/auth/qr/status'))
})

test('QR matrices keep finder patterns and render a local SVG', () => {
  const payload = approvePayload('https://core.tenant.test', 'challenge-123')
  const grid = matrix(payload)
  assert.equal(grid[0][0], 1)
  assert.equal(grid[0][6], 1)
  assert.equal(grid[6][0], 1)
  assert.equal(grid[3][3], 1)
  const image = svg(payload)
  assert.match(image, /^<svg /)
  assert.match(image, /<path /)
  assert.doesNotMatch(fs.readFileSync('src/renderer/shell.html', 'utf8'), /autocomplete="off"/)
})

test('approve create and status follow the Core QR protocol', async () => {
  const calls = []
  const qr = createQrAuth({
    request: async () => ({ status: 404, data: null }),
    json: async (url, options = {}) => {
      calls.push({ url, options })
      if (url.endsWith('/api/auth/qr/create')) {
        return { status: 200, data: { challengeId: 'chal-1', pollToken: 'poll-token', expiresIn: 90 } }
      }
      return { status: 200, data: { status: 'approved', access_token: 'access', refresh_token: 'refresh', email: 'ada@tenant.test', expires_in: 300 } }
    }
  })
  const created = await qr.create('https://core.tenant.test', 'approve')
  assert.equal(created.payload, approvePayload('https://core.tenant.test', 'chal-1'))
  assert.equal(calls[0].options.body.mode, 'approve')
  const status = await qr.status(created.coreUrl, created.challengeId, created.pollToken)
  assert.equal(status.status, 'approved')
  assert.match(calls[1].url, /\/api\/auth\/qr\/status\?challengeId=chal-1$/)
  assert.equal(calls[1].options.headers['X-QR-Poll-Token'], 'poll-token')
  const session = qr.sessionFromStatus(status, {
    workspace: 'https://bots.tenant.test', coreUrl: created.coreUrl,
    clientId: 'bots-desktop', tokenUrl: 'https://core.tenant.test/token', logoutUrl: 'https://core.tenant.test/logout'
  })
  assert.equal(session.access, 'access')
  assert.equal(session.email, 'ada@tenant.test')
})

test('link create asks Core for a link code', async () => {
  const qr = createQrAuth({
    request: async () => ({ status: 404, data: null }),
    json: async (url, options = {}) => {
      assert.equal(options.body.mode, 'link')
      assert.equal(options.headers.Authorization, 'Bearer access')
      return { status: 200, data: { code: 'link-9', expiresIn: 60 } }
    }
  })
  const created = await qr.create('https://core.tenant.test', 'link', 'access')
  assert.equal(created.payload, linkPayload('https://core.tenant.test', 'link-9'))
})
