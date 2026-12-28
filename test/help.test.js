const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { install } = require('../src/main/menu')
const { parse } = require('../src/main/deep-links')
const { navigationURL } = require('../src/main/help')
const { translate } = require('../src/shared/i18n')
const service = require('../spec/service.json')
const { helpMenuKeys } = require('../spec/i18n.json')

const labels = {
  en: ['Help', 'Documentation', 'Help Assistant'],
  es: ['Ayuda', 'Documentación', 'Asistente de ayuda']
}
for (const language of ['en', 'es']) {
  test(language + ' Help menu shortcuts open the in-app views', () => {
    let template
    const routes = []
    const t = key => translate(language, key)
    install({
      buildFromTemplate: items => items,
      setApplicationMenu(items) { template = items }
    }, { t, language, go: route => routes.push(route) })
    const menu = template.find(item => item.role === 'help')
    assert.deepEqual(helpMenuKeys.map(t), labels[language])
    assert.deepEqual([menu.label, ...menu.submenu.map(item => item.label)], labels[language])
    assert.deepEqual(menu.submenu.map(item => item.accelerator), ['F1', 'CmdOrCtrl+Shift+H'])
    menu.submenu.forEach(item => item.click())
    assert.deepEqual(routes, ['#help/docs', '#help/assistant'])
  })
}

test('Help links replace only the workspace hash and use the configured origin at startup', () => {
  const origin = 'https://team.example:8443'
  const current = origin + '/rooms/team?thread=123'
  for (const topic of ['docs', 'assistant']) {
    const route = 'help/' + topic
    assert.ok(service.deepLinks.routes.includes(route))
    assert.ok(JSON.parse(fs.readFileSync('spec/service.blastospec', 'utf8')).deepLinks.routes.includes(route))
    const link = parse('blasto-bots://' + route)
    assert.deepEqual(link, { kind: 'view', path: '#' + route })
    assert.equal(navigationURL(origin, current + '#old', link.path), current + '#' + route)
    for (const other of ['', 'file:///shell.html', 'https://team.example/rooms']) {
      assert.equal(navigationURL(origin, other, link.path), origin + '/#' + route)
    }
  }
  assert.equal(navigationURL(origin, current, '/'), origin + '/')
  for (const bad of ['other', 'docs/extra', 'assistant?x=1', 'docs#x', '../docs', '%64ocs']) {
    assert.equal(parse('blasto-bots://help/' + bad), null)
  }
})

test('workspace preload exposes fixed Help actions without forwarding arguments', () => {
  const calls = []
  let bridge
  const electron = {
    contextBridge: { exposeInMainWorld(name, api) { bridge = api } },
    ipcRenderer: { on() {}, invoke(channel, value) { calls.push([channel, value]) } }
  }
  vm.runInNewContext(fs.readFileSync('src/preload/index.js', 'utf8'), {
    process: { isMainFrame: true }, location: { protocol: 'https:' }, require: () => electron
  })
  assert.equal(bridge.platform, 'desktop')
  bridge.openHelpDocs('https://outside.example')
  bridge.openHelpAssistant('/settings')
  assert.deepEqual(calls, [['desktop:helpDocs', undefined], ['desktop:helpAssistant', undefined]])
})

test('the preload reports a language change and leaves the workspace lang alone', () => {
  const listeners = {}
  const events = []
  const document = { documentElement: { lang: 'es', dataset: {}, setAttribute() {} } }
  const window = { addEventListener() {}, dispatchEvent: event => events.push([event.type, event.detail]) }
  vm.runInNewContext(fs.readFileSync('src/preload/index.js', 'utf8'), {
    process: { isMainFrame: true }, location: { protocol: 'https:' }, document, window,
    CustomEvent: class { constructor(type, { detail }) { Object.assign(this, { type, detail }) } },
    require: () => ({
      contextBridge: { exposeInMainWorld() {} },
      ipcRenderer: { on(channel, fn) { (listeners[channel] ??= []).push(fn) }, invoke() {} }
    })
  })
  for (const listener of listeners['desktop:locale']) listener({}, 'en')
  assert.equal(document.documentElement.lang, 'es')
  assert.equal(events[0][0], 'blasto:locale-change')
  assert.equal(events[0][1].language, 'en')
})

test('desktop sources contain no external documentation links', () => {
  for (const file of fs.readdirSync('src', { recursive: true })) {
    if (/\.(js|html|json|css)$/.test(file)) {
      assert.doesNotMatch(fs.readFileSync('src/' + file, 'utf8'), /blasto\.dev\/docs/i, file)
    }
  }
})
