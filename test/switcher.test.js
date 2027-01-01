const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const { parsePayload, installed, createSwitcher, handoff } = require('../src/main/switcher')
const { switchOrigin, coreRoute } = require('../src/main/security')
const { parse, register } = require('../src/main/deep-links')
const { dictionaries } = require('../src/shared/i18n')
const { packaged } = require('../scripts/verify-compiled')

const origin = 'https://bots.tenant.test'
const row = id => ({
  id, name: 'Blasto ' + id[0].toUpperCase() + id.slice(1), icon_key: id, web_url: 'https://' + id + '.tenant.test',
  uri_scheme: ['core', 'admin'].includes(id) ? null : 'blasto-' + id + '://', sso_handoff: true
})
const bots = row('bots')
const vibe = row('vibe')
const core = row('core')
const payload = (entitled_apps = [vibe, bots], revision = 1) => ({
  api_version: '1', switcher: { current_app: 'bots', revision, entitled_apps }
})
const response = (status, data) => ({ status, ok: status === 200, json: async () => data })

test('strict v1 data, additive envelope and server order', () => {
  const rows = [bots, vibe, core]
  assert.deepEqual(parsePayload({ ...payload(rows), tenant_id: 4 }).entitled_apps, rows)
  // An older workspace still lists Blasto Admin. The other apps have to stay.
  assert.deepEqual(parsePayload(payload([bots, row('admin'), vibe])).entitled_apps, [bots, vibe])
  for (const bad of [null, {}, { ...payload(), api_version: 1 }, payload([vibe, vibe]), payload(null),
    payload([], -1), payload([], 0.5), { api_version: '1', switcher: { ...payload().switcher, current_app: 'pulse' } }]) {
    assert.equal(parsePayload(bad), null)
  }
  for (const patch of [{ locked: true }, { id: 'constructor' }, { icon_key: 'admin' }, { name: 'Other' },
    { uri_scheme: 'file://' }, { sso_handoff: 1 }, { web_url: 'https://vibe.test/?token=a' }]) {
    assert.equal(parsePayload(payload([{ ...vibe, ...patch }])), null)
  }
})

test('origin validation, local opt-in, no credentials or placeholder destinations', t => {
  const was = process.env.BLASTO_LOCAL_MODE
  t.after(() => {
    if (was === undefined) delete process.env.BLASTO_LOCAL_MODE
    else process.env.BLASTO_LOCAL_MODE = was
  })
  delete process.env.BLASTO_LOCAL_MODE
  assert.equal(switchOrigin(origin + '/'), origin)
  assert.equal(switchOrigin('http://localhost:8000'), null)
  process.env.BLASTO_LOCAL_MODE = 'true'
  for (const url of ['http://localhost:8000', 'http://127.0.0.1']) {
    assert.equal(switchOrigin(url), url)
    assert.equal(coreRoute(url + '/authorize', url), false)
  }
  for (const url of ['http://127.1', 'http://localhost.evil', 'http://[::1]', 'file:///tmp', 'https://a@host',
    'https://placeholder.test', 'https://bots.example.com', 'https://host.invalid', 'https://host:65536',
    'https://host/..', 'https://host#', 'https://host?', 'https://host\\evil', 'https://%61', 'https://*.test']) {
    assert.equal(switchOrigin(url), null, url)
    assert.equal(parse('blasto-bots://open?origin=' + encodeURIComponent(url)), null)
  }
})

test('incoming events bind only one validated origin, discarding extraneous secrets', () => {
  const link = 'blasto-bots://open?origin=' + encodeURIComponent(origin) + '&token=discard&secret=discard'
  const expected = { kind: 'open', origin }
  assert.deepEqual(parse(link), expected)
  for (const bad of [link + '&origin=' + origin, link + '#bad', 'blasto-bots://open?token=a',
    link.replace('open', 'open/path'), link.replace('open', 'user@open')]) assert.equal(parse(bad), null)
  const app = new EventEmitter()
  const events = []
  app.isPackaged = true
  app.setAsDefaultProtocolClient = scheme => assert.equal(scheme, 'blasto-bots')
  register(app, item => events.push(item), () => events.push('focus'))
  app.emit('open-url', { preventDefault() {} }, link)
  app.emit('second-instance', {}, ['program', link])
  app.emit('second-instance', {}, [])
  assert.deepEqual(events, [expected, expected, 'focus'])
})

test('authenticated fallback, focus throttle, revision refresh, transient errors and refusals', async () => {
  let time = 0
  let source = origin
  const calls = []
  const replies = [response(404), response(200, payload()), response(500), null,
    response(200, payload([bots, core], 2)), response(402), response(503)]
  const service = createSwitcher(() => source, async (url, options) => {
    calls.push(url)
    assert.equal(options.credentials, 'include')
    assert.equal(options.redirect, 'error')
    const reply = replies.shift()
    if (!reply) throw Error('offline')
    return reply
  }, () => {}, () => time)
  await service.refresh('boot')
  await service.refresh('focus')
  await service.refresh('revision', 1)
  assert.deepEqual(calls, [origin + '/api/entitlements', origin + '/api/app-switcher'])
  time += 60000
  await service.refresh('focus')
  await service.refresh('revision', 2)
  assert.deepEqual(service.rows(), [vibe, bots])
  await service.refresh('revision', 2)
  assert.deepEqual(service.rows(), [bots, core])
  // An older workspace can still answer 402. It is an ordinary refusal.
  await service.refresh('load')
  await service.refresh('load')
  assert.deepEqual(service.rows(), [])
  assert.equal(await service.launch('core', assert.fail, assert.fail), false)
  source = 'https://other.test'
  assert.deepEqual(service.rows(), [])
})

test('revocation during fetch or probe invalidates delayed completions and cached launches', async () => {
  let resolve
  const pending = new Promise(done => { resolve = done })
  let next = response(200, payload())
  const service = createSwitcher(() => origin, async () => next, () => {})
  await service.refresh()
  const opened = []
  const launch = service.launch('vibe', () => pending, url => opened.push(url))
  next = pending
  const loading = service.refresh()
  service.clear()
  resolve(response(200, payload()))
  await loading
  assert.equal(await launch, false)
  assert.deepEqual(opened, [])
  assert.deepEqual(service.rows(), [])
  for (const rows of [[], [vibe]]) {
    next = response(200, payload(rows))
    await service.refresh()
    assert.equal(await service.launch('vibe', assert.fail, assert.fail), false)
  }
})

test('platform protocol lookups and native launch with browser fallback', async () => {
  const scheme = vibe.uri_scheme
  assert.equal(await installed({ getApplicationNameForProtocol: () => 'Vibe' }, scheme, 'darwin'), true)
  assert.equal(await installed({ getApplicationInfoForProtocol: async () => ({ path: '' }) }, scheme, 'win32'), false)
  assert.equal(await installed({}, scheme, 'linux', async (command, args) => {
    assert.equal(command, 'xdg-mime')
    assert.deepEqual(args, ['query', 'default', 'x-scheme-handler/blasto-vibe'])
    return { stdout: 'vibe.desktop\n' }
  }), true)
  const uri = scheme + 'open?origin=' + encodeURIComponent(vibe.web_url)
  for (const [target, probe, fail, expected] of [
    [vibe, () => true, false, [uri]], [vibe, () => false, false, [vibe.web_url]],
    [vibe, () => { throw Error() }, false, [vibe.web_url]], [vibe, () => true, true, [uri, vibe.web_url]],
    [core, assert.fail, false, [core.web_url]]
  ]) {
    const calls = []
    await handoff(target, probe, url => {
      calls.push(url)
      if (fail && url === uri) throw Error()
    }, () => true)
    assert.deepEqual(calls, expected)
  }
})

test('switcher copy, image isolation, styles and package parity', () => {
  const keys = 'aria_label menu_label sheet_title current_badge search_placeholder no_results shortcut_hint loading error retry opening_web close'.split(' ')
  for (const strings of Object.values(dictionaries)) {
    for (const key of keys) assert.ok(strings['switcher_' + key].trim())
  }
  assert.equal(dictionaries.es.switcher_menu_label, 'Sus aplicaciones de Blasto')
  for (const id of ['command-center', 'vibe', 'pulse', 'core', 'bots']) {
    assert.ok(packaged.includes('assets/' + id + '.svg'))
    assert.ok(fs.existsSync('assets/' + id + '.svg'))
  }
  const html = fs.readFileSync('src/renderer/switcher.html', 'utf8')
  assert.match(html, /img-src 'self'/)
  const css = fs.readFileSync('src/renderer/switcher.css', 'utf8')
  assert.match(fs.readFileSync('src/renderer/tokens.css', 'utf8'), /img \{[^}]*box-shadow: 0 0 0 1px var\(--tile-line\)/)
  assert.match(css, /header \{[^}]*background: var\(--rail\)/)
  assert.match(css, /^:root \{[^}]*background: transparent/)
  assert.doesNotMatch(css, /#f44d18|#ad4828|#f29a75/i)
})

test('rendered brand collapses and restores menu focus, quick jump filters and traps Tab', () => {
  const listeners = {}
  const document = { documentElement: {}, addEventListener(name, fn) { listeners[name] = fn } }
  class Node {
    constructor(tag) {
      this.tag = tag
      this.children = []
      this.value = ''
    }
    append(...children) { this.children.push(...children) }
    replaceChildren(...children) { this.children = children }
    setAttribute(name, value) { this[name] = String(value) }
    removeAttribute(name) { delete this[name] }
    focus() { document.activeElement = this; this.onfocus?.() }
    showModal() { this.modal = true }
    scrollIntoView() {}
    remove() { document.body.replaceChildren() }
    querySelector(tag) {
      return this.children.find(node => node.tag === tag) ||
        this.children.map(node => node.querySelector(tag)).find(Boolean)
    }
  }
  const header = new Node('header')
  document.body = new Node('body')
  document.createElement = tag => new Node(tag)
  document.querySelector = name => name === 'header' ? header : new Node('span')
  const launches = []
  const appSwitcher = {
    subscribe(fn) { listeners.render = fn },
    jump(fn) { listeners.jump = fn },
    expand() {},
    launch(id, browser) { launches.push([id, browser]); return true }
  }
  vm.runInNewContext(fs.readFileSync('src/renderer/switcher.js', 'utf8'), { document, window: { appSwitcher } })
  const render = apps => listeners.render({ language: 'en', strings: dictionaries.en, apps })
  const key = key => listeners.keydown({ key, preventDefault() {} })
  for (const apps of [[], [bots]]) {
    render(apps)
    const brand = header.children[0]
    assert.equal(brand.tag, 'div')
    assert.equal(brand.onclick, undefined)
    assert.equal(brand['aria-haspopup'], undefined)
    assert.equal(brand.children.length, 2)
    listeners.jump()
    assert.equal(document.body.children.length, 0)
  }
  render([vibe, core, bots])
  const trigger = header.children[0]
  trigger.onclick()
  assert.equal(document.activeElement.id, 'vibe')
  key('ArrowUp')
  assert.equal(document.activeElement['aria-current'], 'page')
  document.activeElement.onclick({})
  assert.equal(document.activeElement, trigger)
  assert.deepEqual(launches, [])
  listeners.jump()
  const dialog = document.body.children[0]
  assert.ok(dialog.modal)
  const input = document.activeElement
  key('End')
  assert.equal(input['aria-activedescendant'], 'bots')
  key('Home')
  key('ArrowDown')
  assert.equal(input['aria-activedescendant'], 'core')
  key('Tab')
  assert.equal(document.activeElement.tag, 'button')
  key('Tab')
  assert.equal(document.activeElement, input)
  input.value = 'none'
  input.oninput()
  assert.equal(dialog.querySelector('p').hidden, false)
  key('Enter')
  assert.deepEqual(launches, [])
  input.value = 'ViB'
  input.oninput()
  key('Enter')
  assert.deepEqual(launches, [['vibe', false]])
  listeners.jump()
  key('Escape')
  assert.equal(document.activeElement, trigger)
})

test('a revision is a hash, so a lower value still refreshes the list', async () => {
  let next = response(200, payload([bots, vibe], 900))
  let calls = 0
  const service = createSwitcher(() => origin, async () => { calls++; return next }, () => {})
  await service.refresh('load')
  next = response(200, payload([bots, core], 40))
  await service.refresh('revision', 900)
  assert.equal(calls, 1)
  await service.refresh('revision', 40)
  assert.deepEqual(service.rows(), [bots, core])
  await service.refresh('revision', NaN)
  assert.equal(calls, 2)
  assert.match(fs.readFileSync('src/main/index.js', 'utf8'), /'x-blasto-switcher-revision'/)
})

test('account changes and authentication errors replace cached rows', async () => {
  let next
  const service = createSwitcher(() => origin, async () => next, () => {})
  for (const [user, revision, rows] of [['first', 10, [bots, vibe]], ['second', 1, [core, bots]]]) {
    next = response(200, { tenant_id: 'tenant', user_sub: user, ...payload(rows, revision) })
    await service.refresh('load')
    assert.deepEqual(service.rows(), rows)
  }
  next = response(401)
  await service.refresh('load')
  assert.deepEqual(service.rows(), [])
})

test('header IPC requires its own top frame and never uses a caller-supplied destination', async () => {
  const { mountHeader } = require('../src/main/header')
  let header, invoke
  const opened = []
  class View {
    constructor() { this.webContents = new EventEmitter() }
    setBounds(bounds) { this.bounds = bounds }
    setBackgroundColor() {}
  }
  class Header extends View {
    constructor() {
      super()
      header = this.webContents
      header.setWindowOpenHandler = () => {}
      header.loadURL = url => { header.mainFrame = { url } }
    }
  }
  const electron = {
    WebContentsView: Header, ipcMain: { handle(name, fn) { if (name === 'desktop:switch') invoke = fn } },
    shell: { openExternal(url) { opened.push(url) } }
  }
  const service = createSwitcher(() => origin, async () => response(200, payload([core, bots])), () => {})
  await service.refresh()
  const win = Object.assign(new EventEmitter(), { contentView: { addChildView() {} }, getContentSize: () => [640, 480] })
  const page = new View()
  mountHeader(electron, win, page, service, () => ({ active: true }))
  assert.equal(page.bounds.y, 48)
  const event = { sender: header, senderFrame: header.mainFrame }
  const data = { id: 'core', web_url: 'https://bad.test' }
  assert.equal(await invoke({ ...event, sender: page.webContents }, data), false)
  assert.equal(await invoke({ ...event, senderFrame: { ...header.mainFrame } }, data), false)
  assert.equal(await invoke(event, { id: 'vibe' }), false)
  assert.equal(await invoke(event, data), true)
  assert.deepEqual(opened, [core.web_url])
})
