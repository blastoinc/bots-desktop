const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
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
  assert.deepEqual(themePayload({ themeSource: 'system', shouldUseDarkColors: true }), {
    source: 'system', dark: true, theme_preference: 'system', resolved: 'dark'
  })
  assert.deepEqual(themePayload({ themeSource: 'light', shouldUseDarkColors: false }, 'light'), {
    source: 'light', dark: false, theme_preference: 'light', resolved: 'light'
  })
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
  assert.match(await response.text(), /Vuelva a Blasto Bots Desktop/)
  assert.deepEqual(received, [{ state: 'abc', code: 'a' }])
})

test('portable download names', () => {
  assert.equal(sanitizeFilename('../a\\CON.txt'), '_CON.txt')
  assert.equal(sanitizeFilename('..'), 'download')
  assert.equal(sanitizeFilename('a:b?.txt. '), 'a_b_.txt')
})

test('attachment download names are sanitized', () => {
  for (const [value, expected] of [
    ['../../report.pdf', 'report.pdf'],
    ['C:\\temp\\notes.txt', 'notes.txt'],
    ['informe año.pdf', 'informe año.pdf'],
    ['"quarter" <1>.xlsx', '_quarter_ _1_.xlsx'],
    ['a\r\nb.csv', 'a__b.csv'],
    ['invoice\u202efdp.exe', 'invoice_fdp.exe'],
    ['\u200efile.txt', '_file.txt'],
    ['.profile', 'profile'],
    ['NUL.tar.gz', '_NUL.tar.gz'],
    ['x'.repeat(200) + '.tar.gz', 'x'.repeat(53) + '.tar.gz'],
    ['x'.repeat(200) + '.pdf', 'x'.repeat(56) + '.pdf'],
    ['', 'download']
  ]) assert.equal(sanitizeFilename(value), expected)
})

test('attachments prompt for a safe destination and never open', () => {
  const client = new EventEmitter()
  const workspaceContents = {}
  class Notification { static isSupported() { return false } }
  // Any attempt to open the file fails because shell has no open methods.
  installDownloads(client, { Notification, app: { getPath: () => 'downloads' }, shell: {} },
    key => key, () => '', contents => contents === workspaceContents)
  function download(contents) {
    const result = { blocked: false }
    const item = Object.assign(new EventEmitter(), {
      getURL: () => origin + '/api/attachments/abc', getFilename: () => '../run\u202efdp.exe',
      setSaveDialogOptions(options) { result.options = options },
      setSavePath() { assert.fail('the save dialog must not be skipped') },
      getSavePath: () => '/chosen', getTotalBytes: () => 1, getReceivedBytes: () => 1
    })
    client.emit('will-download', { preventDefault() { result.blocked = true } }, item, contents)
    item.emit('done', {}, 'completed')
    return result
  }
  assert.deepEqual(download(workspaceContents), {
    blocked: false, options: { title: 'save', defaultPath: path.join('downloads', 'run_fdp.exe') }
  })
  assert.deepEqual(download({}), { blocked: true })
})

test('attachment and context documentation matches the service contract', () => {
  const { attachments, contextUsage, syncWith, webEndpoints } = require('../spec/service.json').webParity
  const doc = fs.readFileSync('docs/WEB_PARITY.md', 'utf8')
  const guide = fs.readFileSync('CLAUDE.md', 'utf8')
  assert.equal(fs.readFileSync('AGENTS.md', 'utf8'), guide)
  const [, body] = doc.split(/^## Files and context\r?\n/m)
  assert.notEqual(body, undefined, 'Missing "## Files and context" in docs/WEB_PARITY.md')
  const section = body.split(/^## /m)[0]
  const lower = section.toLowerCase()
  assert.ok(section.includes(`Up to ${attachments.maxFilesPerMessage} files and ${attachments.maxTotalMB} MB`))
  for (const value of [...attachments.surfaces, ...attachments.input, ...attachments.categories, ...attachments.blocked]) {
    assert.ok(lower.includes(value.toLowerCase()), value)
  }
  for (const value of [...attachments.archives, attachments.policy, attachments.download,
    contextUsage.endpoint, contextUsage.field]) assert.ok(section.includes(value), value)
  for (const endpoint of [attachments.policy, attachments.download, contextUsage.endpoint]) {
    assert.ok(webEndpoints.includes(endpoint), endpoint)
  }
  for (const repo of syncWith) assert.ok(section.includes(repo) && guide.includes(repo), repo)
  assert.equal(attachments.validation, 'server')
  assert.equal(contextUsage.source, 'server')
  for (const text of [doc, guide]) assert.ok(!text.includes('\u2014'))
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
  const blastospec = JSON.parse(fs.readFileSync('spec/service.blastospec', 'utf8'))
  const links = ['home', 'bots']
  assert.deepEqual(blastospec, service)
  assert.deepEqual(service.navigation.menu, ['home'])
  assert.deepEqual(service.navigation.tray, service.navigation.menu)
  assert.deepEqual(service.webParity.views, ['/'])
  for (const link of links) assert.equal(parse('blasto-bots://' + link).path, '/')
  assert.deepEqual(service.navigation.views, service.webParity.views)
  for (const link of ['rooms', 'approvals', 'remote', 'connectors', 'workspace/settings']) {
    assert.equal(parse('blasto-bots://' + link), null)
    assert.equal(service.deepLinks.routes.includes(link), false)
  }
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
