const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { discover, supported } = require('../src/main/api')
const { notifyApproval } = require('../src/main/notifications')
const { remoteManager } = require('../src/main/remote')
const { trayMenu } = require('../src/main/tray')
const { updates } = require('../src/main/updater')
const { translate } = require('../src/shared/i18n')
const t = (key, args) => translate('es', key, args)
const origin = 'https://example.org'

test('discovery tolerates additive capabilities and missing endpoints', async () => {
  const payloads = {
    capabilities: { capabilities: [...supported, 'future.v3'] },
    health: { ok: true },
    state: { bots: [{ status: 'running' }, { status: 'idle' }], approvals: [{ status: 'pending' }] }
  }
  const seen = []
  const result = await discover(origin, async (url, options) => {
    assert.equal(options.redirect, 'error')
    seen.push(url)
    return { ok: true, json: async () => payloads[url.split('/').pop()] }
  })
  assert.deepEqual(seen, Object.keys(payloads).map(k => origin + '/api/' + k))
  assert.deepEqual(result, { capabilities: supported, online: true, active: 1, pending: 1 })
  const failed = await discover(origin, async () => { throw Error() })
  assert.deepEqual(failed, { online: false, active: null, pending: null, capabilities: [] })
  // The web workspace lists bots without a status and sends no approvals.
  payloads.state = { bots: [{ id: 'a' }, { id: 'b' }] }
  const unknown = await discover(origin, async url => ({ ok: true, json: async () => payloads[url.split('/').pop()] }))
  assert.deepEqual([unknown.active, unknown.pending], [null, null])
  await assert.rejects(discover('file:///test'))
})

test('tray displays status and routes all shortcuts', () => {
  const routes = []
  const menu = trayMenu({ t, go: route => routes.push(route) }, origin, { online: true, active: 7, pending: 3 })
  assert.ok(menu.some(item => item.label === 'Bots activos · 7'))
  assert.ok(menu.some(item => item.label === 'Aprobaciones pendientes · 3'))
  menu.filter(item => item.accelerator).forEach(item => item.click())
  assert.deepEqual(routes, ['/'])
  const unknown = trayMenu({ t }, origin, { online: true, active: null, pending: null })
  assert.equal(unknown.some(item => /·/.test(item.label)), false)
})

test('notification actions only open a review once', () => {
  let instance
  class Fake extends EventEmitter {
    static isSupported() { return true }
    constructor(options) { super(); this.options = options }
    show() { instance = this }
  }
  const paths = []
  assert.equal(notifyApproval(Fake, '../x', t, () => {}), false)
  assert.equal(notifyApproval(Fake, 'abc', t, link => paths.push(link.path)), true)
  assert.equal(instance.options.actions[0].text, t('review'))
  assert.deepEqual(paths, [])
  instance.emit('action')
  instance.emit('click')
  assert.deepEqual(paths, ['/'])
})

test('remote sessions reuse windows and invalidate on workspace change', () => {
  const loaded = []
  const manager = remoteManager(() => Object.assign(new EventEmitter(), {
    isMinimized: () => false, show() {}, focus() {}, destroy() { this.emit('closed') },
    async loadURL(url) { loaded.push(url) }
  }), () => origin)
  assert.equal(manager.open('x', true), false)
  assert.equal(manager.open('x/y'), false)
  manager.open('x')
  assert.equal(manager.open('x', true), true)
  assert.deepEqual(loaded, [origin + '/remote/x'])
  manager.clear()
  assert.equal(manager.open('x', true), false)
})

test('updates never download or install without consent', async () => {
  const calls = []
  const updater = Object.assign(new EventEmitter(), {
    async checkForUpdates() { calls.push('check') },
    downloadUpdate() { calls.push('download') },
    quitAndInstall() { calls.push('install') }
  })
  let allow = false
  updates(updater, async () => allow, assert.fail)()
  assert.equal(updater.autoDownload, false)
  assert.equal(updater.autoInstallOnAppQuit, false)
  assert.equal(updater.allowDowngrade, false)
  for (allow of [false, true]) {
    updater.emit('update-available')
    updater.emit('update-downloaded')
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, allow ? ['check', 'download', 'install'] : ['check'])
  }
})

test('every installation sends the same update ID, starting with the first check', async () => {
  let sent
  const updater = Object.assign(new EventEmitter(), { async checkForUpdates() { sent = this.requestHeaders } })
  updates(updater, async () => false, assert.fail)()
  // electron-updater writes these over the random ID that it makes up.
  assert.deepEqual(sent, { 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' })
})

test('a person who asks for updates always learns the result, and the automatic check stays quiet', async () => {
  const told = []
  let fail = false, allow = false
  const updater = Object.assign(new EventEmitter(), {
    async checkForUpdates() { if (fail) throw Error('offline') },
    async downloadUpdate() { throw Error('offline') }
  })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const warn = console.warn
  console.warn = () => {}
  try {
    const check = updates(updater, async () => allow, key => told.push(key))
    check()
    updater.emit('update-not-available')
    fail = true
    check()
    await settle()
    assert.deepEqual(told, [])
    check(true)
    await settle()
    updater.emit('error', Error('offline'))
    assert.deepEqual(told, ['updateFailed'])
    fail = false
    // The automatic check must not silence one that the person started.
    check(true)
    check()
    updater.emit('update-not-available')
    assert.deepEqual(told, ['updateFailed', 'updateCurrent'])
    allow = true
    updater.emit('update-available')
    await settle()
    assert.deepEqual(told, ['updateFailed', 'updateCurrent', 'updateFailed'])
  } finally { console.warn = warn }
})
