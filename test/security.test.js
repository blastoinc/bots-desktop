const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { workspace, trusted, external, preferences, guard, shellURL, normalizeBlastoUrl, workspaceOrigin } = require('../src/main/security')
const { parse, register } = require('../src/main/deep-links')
const origin = 'https://bots.blasto.dev'

test('workspace accepts only credential-free HTTPS origins', () => {
  assert.equal(workspace('https://EXAMPLE.com:443/'), 'https://example.com')
  assert.equal(workspace('https://example.com:123'), 'https://example.com:123')
  assert.equal(normalizeBlastoUrl('tenant.test'), 'https://tenant.test')
  assert.equal(workspaceOrigin('http://localhost:8080'), 'http://localhost:8080')
  assert.equal(workspaceOrigin('http://example.com'), null)
  for (const invalid of [null, 'http://host', 'https://host/path', 'https://host?x', 'https://host#x',
    'https://me@host', 'https://host\\evil', 'file:///tmp', 'https://%']) assert.equal(workspace(invalid), null)
  assert.ok(trusted(origin + '/bots', origin))
  for (const url of [origin + '.evil', 'blob:' + origin + '/abc', 'https://user@bots.blasto.dev', origin + ':88']) {
    assert.equal(trusted(url, origin), false)
  }
  for (const url of ['javascript:x', 'file:///tmp/a', 'http://example.org', 'data:,a', 'custom:foo']) {
    assert.equal(external(url), null)
  }
  assert.equal(external('mailto:test@example.org'), 'mailto:test@example.org')
})

test('window security and navigation policy apply to both window types', () => {
  const prefs = preferences('test', 'dark')
  assert.deepEqual(prefs.additionalArguments, ['--blasto-theme=dark'])
  for (const k of ['contextIsolation', 'sandbox', 'webSecurity', 'spellcheck']) assert.equal(prefs[k], true)
  assert.equal(prefs.nodeIntegration, false)
  for (const local of [true, false]) {
    const contents = new EventEmitter()
    const opened = []
    contents.setWindowOpenHandler = fn => { contents.popup = fn }
    guard(contents, () => origin, local, async url => opened.push(url), () => {})
    function blocked(url, name = 'will-navigate') {
      let denied = false
      contents.emit(name, { preventDefault() { denied = true } }, url)
      return denied
    }
    assert.equal(blocked(shellURL), !local)
    assert.equal(blocked('file:///etc/passwd'), true)
    assert.equal(blocked(origin + '/rooms'), false)
    assert.equal(blocked('https://outside.dev', 'will-redirect'), true)
    assert.equal(contents.popup({ url: 'https://outside.dev' }).action, 'deny')
    assert.equal(contents.popup({ url: 'javascript:x' }).action, 'deny')
    assert.deepEqual(opened, ['https://outside.dev/'])
  }
})

test('dropped local files cannot navigate a window or open externally', () => {
  assert.equal(preferences('test').navigateOnDragDrop, false)
  for (const local of [true, false]) {
    const contents = new EventEmitter()
    const opened = []
    const loaded = []
    contents.setWindowOpenHandler = fn => { contents.popup = fn }
    contents.loadURL = async url => loaded.push(url)
    guard(contents, () => origin, local, async url => opened.push(url), () => assert.fail('dropped files are not deep links'))
    for (const url of ['file:///home/user/report.pdf', 'file:///C:/Users/user/page.html', 'file://server/share/a.zip',
      'FILE:///tmp/a.svg', shellURL + '.html']) {
      for (const name of ['will-navigate', 'will-redirect']) {
        let denied = false
        contents.emit(name, { preventDefault() { denied = true } }, url)
        assert.equal(denied, true, name + ' ' + url)
      }
      assert.equal(contents.popup({ url }).action, 'deny')
    }
    assert.deepEqual([...opened, ...loaded], [])
  }
})

test('strict deep links map to review and session routes', () => {
  for (const kind of ['bot', 'room', 'approval', 'remote']) {
    assert.equal(parse('blasto-bots://' + kind + '/A_1-2').path, '/' + kind + (kind === 'remote' ? '' : 's') + '/A_1-2')
  }
  assert.equal(parse('blasto-bots://settings').kind, 'settings')
  for (const bad of ['bot/', 'bot/..', 'bot/%2f', 'room/a?b', 'settings/x', 'approval/a/approve', 'remote/' + 'x'.repeat(129)]) {
    assert.equal(parse('blasto-bots://' + bad), null)
  }
  const app = new EventEmitter()
  const calls = []
  register(app, link => calls.push(link.kind), () => calls.push('focus'))
  app.emit('second-instance', {}, ['exe', 'blasto-bots://bot/42'])
  app.emit('open-url', { preventDefault() {} }, 'blasto-bots://settings')
  app.emit('second-instance', {}, [])
  assert.deepEqual(calls, ['bot', 'settings', 'focus'])
})
