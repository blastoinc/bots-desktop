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
  const status = await qr.status(created.coreUrl, created.challengeId, created.pollToken, 'bots-desktop')
  assert.equal(status.status, 'approved')
  assert.match(calls[1].url, /\/api\/auth\/qr\/status\?challengeId=chal-1&clientId=bots-desktop$/)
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

/** Both copies of the format bits, highest bit first. A scanner reads them before anything else. */
function formats(grid) {
  const last = grid.length - 1
  const near = [0, 1, 2, 3, 4, 5, 7, 8].map(row => grid[row][8]).concat([7, 5, 4, 3, 2, 1, 0].map(col => grid[8][col]))
  const far = [0, 1, 2, 3, 4, 5, 6, 7].map(i => grid[8][last - i]).concat([6, 5, 4, 3, 2, 1, 0].map(i => grid[last - i][8]))
  return [near, far].map(bits => bits.map(Number).reverse().join(''))
}

test('QR codes carry the standard format and version numbers, so phones can scan them', () => {
  // ISO/IEC 18004 lists these for error correction M, one for each mask.
  const standard = ['101010000010010', '101000100100101', '101111001111100', '101101101001011',
    '100010111111001', '100000011001110', '100111110010111', '100101010100000']
  for (const length of [14, 40, 62, 84, 106, 122, 152, 180, 213]) {
    const [near, far] = formats(matrix('x'.repeat(length)))
    assert.ok(standard.includes(near), length + ' characters: ' + near)
    assert.equal(far, near)
  }
  for (const [length, size, version] of [[122, 45, '000111110010010100'], [152, 49, '001000010110111100']]) {
    const grid = matrix('x'.repeat(length))
    assert.equal(grid.length, size)
    const bits = pick => Array.from({ length: 18 }, (_, i) => pick(Math.floor(i / 3), size - 11 + i % 3)).reverse().join('')
    assert.equal(bits((near, far) => grid[near][far]), version)
    assert.equal(bits((near, far) => grid[far][near]), version)
  }
})

test('QR sign-in and linking read exactly what Core sends', async () => {
  const core = 'https://core.tenant.test'
  const access = ['e30', Buffer.from(JSON.stringify({ sub: 'user-1', email: 'ada@tenant.test' })).toString('base64url'), 'x'].join('.')
  const answers = {
    link: { challengeId: 'chal-2', qrUri: linkPayload(core, 'link-9'), qrSvg: '<svg/>', expiresAt: '2030-01-01T00:03:00Z' },
    status: {
      status: 'approved', baseUrl: core, coreUrl: core, email: 'ada@tenant.test', displayName: 'Ada', avatarUrl: '',
      tokens: { accessToken: access, refreshToken: 'refresh', expiresAt: '2030-01-01T00:05:00Z' }
    }
  }
  const qr = createQrAuth({
    request: async () => ({ status: 404, data: null }),
    json: async (_url, options = {}) => ({ status: 200, data: options.body ? answers.link : answers.status })
  })
  const linked = await qr.create(core, 'link', 'access')
  assert.equal(linked.payload, linkPayload(core, 'link-9'))
  assert.equal(linked.expiresAt, Date.parse('2030-01-01T00:03:00Z'))
  const grant = {
    workspace: 'https://bots.tenant.test', coreUrl: core, clientId: 'bots-desktop', tokenUrl: core + '/token', logoutUrl: core + '/logout'
  }
  const session = qr.sessionFromStatus(await qr.status(core, 'chal-1', 'poll-token', 'bots-desktop'), grant)
  assert.equal(session.workspace, 'https://bots.tenant.test')
  assert.equal(session.sub, 'user-1')
  assert.equal(session.displayName, 'Ada')
  assert.equal(session.idToken, null)
  assert.equal(session.expires, Date.parse('2030-01-01T00:05:00Z'))
  // Core answers this way when the person may not use Bots.
  assert.equal(qr.sessionFromStatus({ status: 'approved', tokens: { accessToken: '', refreshToken: '' } }, grant), null)
  answers.link.qrUri = 'https://core.tenant.test/?code=link-9'
  await assert.rejects(qr.create(core, 'link', 'access'))
})
