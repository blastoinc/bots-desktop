const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { translate, systemLanguage } = require('../src/shared/i18n')
const { acceptLanguage, syncHeaders, workspaceRequest, themePayload } = require('../src/main/session')
const { parse } = require('../src/main/deep-links')
const { startLoopbackAuth, authManager } = require('../src/main/auth')
const { sanitizeFilename, installDownloads } = require('../src/main/downloads')
const { contextMenu } = require('../src/main/menu')
const origin = 'https://bots.blasto.dev'

test('system fallback and live header replacement', () => {
  const app = { getLocale: () => 'es-MX', getPreferredSystemLanguages() { throw Error() } }
  assert.equal(systemLanguage(app, 'auto'), 'es')
  assert.equal(systemLanguage(app, 'en'), 'en')
  assert.equal(systemLanguage({ ...app, getPreferredSystemLanguages: () => ['fr'] }, 'auto'), 'es')
  assert.equal(acceptLanguage('en'), 'en-US,en;q=0.9')
  let handler, language = 'es'
  syncHeaders({ webRequest: { onBeforeSendHeaders(fn) { handler = fn } } }, () => origin, () => language)
  function headers(url) {
    let result
    handler({ url, requestHeaders: { 'accept-language': 'fr' } }, data => { result = data.requestHeaders })
    return result
  }
  assert.deepEqual(headers(origin + '/rooms'), { 'Accept-Language': 'es-ES,es;q=0.9' })
  language = 'en'
  assert.deepEqual(headers('wss://bots.blasto.dev/voice'), { 'Accept-Language': acceptLanguage('en') })
  assert.deepEqual(headers(origin + '.example'), { 'accept-language': 'fr' })
})

test('streams share workspace authority and theme includes effective OS choice', () => {
  for (const scheme of ['ws', 'wss', 'https']) {
    assert.ok(workspaceRequest(scheme + '://bots.blasto.dev/events', origin))
    assert.ok(!workspaceRequest(scheme + '://bots.blasto.dev:444/events', origin))
  }
  assert.deepEqual(themePayload({ themeSource: 'system', shouldUseDarkColors: true }), { source: 'system', dark: true })
})

test('strict single-use protocol responses', async () => {
  const prefix = 'blasto-bots://auth/callback?'
  assert.deepEqual(parse(prefix + 'token=abc').data, { token: 'abc' })
  for (const query of ['token=', 'token=a&code=b', 'code=a', 'token=a#x', 'token=a&token=b']) {
    assert.equal(parse(prefix + query), null)
  }
  let url
  const received = []
  const frame = { url: origin, send: (_, value) => received.push(value) }
  frame.top = frame
  const auth = authManager(() => 'en', value => { url = new URL(value) }, () => {})
  assert.ok(await auth.start(frame, 'protocol'))
  assert.equal(auth.receive(parse(prefix + 'code=a&state=bad').data), false)
  const state = url.searchParams.get('state')
  const data = parse(prefix + 'code=a&state=' + state).data
  assert.ok(auth.receive(data))
  assert.ok(!auth.receive(data))
  assert.deepEqual(received, [{ code: 'a', state }])
})

test('loopback validates route and state before delivering once', async t => {
  const received = []
  const server = await startLoopbackAuth({
    state: 'abc', language: () => 'es', complete: data => received.push(data)
  })
  t.after(server.close)
  assert.equal(new URL(server.redirectUri).hostname, '127.0.0.1')
  for (const suffix of ['?code=a&state=bad', '?token=a', '/other?code=a&state=abc']) {
    assert.equal((await fetch(server.redirectUri + suffix)).status, 400)
  }
  const response = await fetch(server.redirectUri + '?code=a&state=abc')
  assert.equal(response.status, 200)
  assert.match(await response.text(), /Respuesta recibida/)
  assert.deepEqual(received, [{ state: 'abc', code: 'a' }])
})

test('portable download names', () => {
  assert.equal(sanitizeFilename('../a\\CON.txt'), '_CON.txt')
  assert.equal(sanitizeFilename('..'), 'download')
  assert.equal(sanitizeFilename('a:b?.txt. '), 'a_b_.txt')
})

for (const language of ['en', 'es']) {
  const t = (key, args) => translate(language, key, args)
  test(language + ' localized context actions and download lifecycle', () => {
    const menu = contextMenu({}, { isEditable: true, editFlags: {}, dictionarySuggestions: ['abc'], linkURL: origin }, t)
    assert.equal(menu[0].label, 'abc')
    assert.equal(menu.at(-1).label, language === 'es' ? 'Copiar dirección del enlace' : 'Copy link address')
    assert.ok(menu.some(item => item.label === t('pasteAndMatchStyle')))
    const client = new EventEmitter()
    let notice, revealed
    class Notification extends EventEmitter {
      static isSupported() { return true }
      constructor(options) { super(); this.options = options }
      show() { notice = this }
      close() {}
    }
    installDownloads(client, {
      Notification, app: { getPath: () => '.' }, shell: { showItemInFolder: file => { revealed = file } }
    }, t, () => '12:00', () => true)
    const item = Object.assign(new EventEmitter(), {
      getFilename: () => 'a.txt', setSaveDialogOptions() {}, getSavePath: () => '/chosen',
      getTotalBytes: () => 10, getReceivedBytes: () => 5
    })
    client.emit('will-download', {}, item)
    item.emit('updated', {}, 'progressing')
    assert.match(notice.options.body, /50%/)
    item.emit('done', {}, 'completed')
    assert.equal(notice.options.title, language === 'es' ? 'Descarga completada' : 'Download complete')
    assert.match(notice.options.body, /12:00/)
    notice.emit('click')
    assert.equal(revealed, '/chosen')
  })
}

test('web routes and local preferences remain distinct', () => {
  const service = require('../spec/service.json')
  const links = ['home', 'bots', 'rooms', 'approvals', 'remote', 'connectors', 'workspace/settings']
  assert.deepEqual(links.map(link => parse('blasto-bots://' + link).path), service.webParity.views)
  assert.deepEqual(parse('blasto-bots://settings'), { kind: 'settings' })
  assert.equal(require('../src/main/session').partition, service.webParity.partition)
})

test('the service contract and both catalogs cover native menu labels', () => {
  const { install } = require('../src/main/menu')
  const { dictionaries } = require('../src/shared/i18n')
  for (const language of ['en', 'es']) {
    const t = key => translate(language, key)
    const menu = { buildFromTemplate: items => items, setApplicationMenu() {} }
    install(menu, { t, language })
    assert.equal(acceptLanguage(language), require('../spec/i18n.json').workspaceSync['Accept-Language'][language])
    const html = require('node:fs').readFileSync(require.resolve('../src/renderer/shell.html'), 'utf8')
    for (const [, key] of html.matchAll(/data-text="(\w+)"/g)) assert.ok(dictionaries[language][key], key)
  }
})
