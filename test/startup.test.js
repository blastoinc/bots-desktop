const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { EventEmitter } = require('node:events')
const { shellURL } = require('../src/main/security')
const { createSharedAccounts } = require('../src/main/accounts')
const { dictionaries } = require('../src/shared/i18n')

const index = require.resolve('../src/main/index')
const origin = 'https://bots.tenant.test'
const configured = { version: 2, workspaceUrl: origin, configured: true }
const ada = {
  baseUrl: origin, coreUrl: 'https://core.tenant.test', email: 'ada@tenant.test', sub: 'ada', clientId: 'bots-desktop',
  tokens: { accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3600000 }
}
const noop = () => {}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function settle() {
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve))
}

/**
 * Runs the main process against a small Electron. The first page stays unfinished until the test calls paint(). With
 * packaged the app may look for updates, and the workspace page stays unfinished until the test calls finish().
 */
async function launch(t, settings, { account = false, packaged = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bots-main-'))
  const accounts = path.join(dir, 'shared-accounts.json')
  process.env.BLASTO_SHARED_ACCOUNTS_PATH = accounts
  if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings))
  const share = value => createSharedAccounts(accounts).upsert(value)
  if (account) share(ada)
  fs.writeFileSync(path.join(dir, 'core-session'), 'sealed')
  t.mock.method(fs, 'watch', noop)

  const steps = [], checks = [], connections = [], handlers = {}, views = [], titles = [], exits = [], messages = []
  let menu, paint, finish, send, cleared = 0
  const painted = new Promise(resolve => { paint = resolve })
  const finished = new Promise(resolve => { finish = resolve })
  // Unlisted Electron members accept any call and do nothing.
  const loose = target => new Proxy(target, { get: (object, key) => key in object || typeof key === 'symbol' ? object[key] : noop })
  const emitter = members => loose(Object.assign(new EventEmitter(), members))
  const contents = () => emitter({
    mainFrame: { url: '' }, navigationHistory: { clear() { cleared++ } },
    getURL() { return this.mainFrame.url },
    async loadURL(url) {
      this.mainFrame.url = url
      if (this === views[0].webContents) {
        steps.push(url)
        if (steps.filter(step => step === url).length === 1 && url === shellURL) await painted
        if (packaged && url.startsWith(origin)) await finished
      }
      this.emit('did-navigate', {}, url)
      this.emit('did-finish-load')
    }
  })
  const windows = []
  const app = emitter({
    isPackaged: packaged, requestSingleInstanceLock: () => true, whenReady: async () => {}, exit: code => exits.push(code),
    getPath: () => dir, getLocale: () => 'en-US', getPreferredSystemLanguages: () => ['en-US']
  })
  const electron = {
    app, ipcMain: { handle(channel, callback) { handlers[channel] = callback } }, autoUpdater: emitter({}), net: {},
    nativeTheme: emitter({ shouldUseDarkColors: true }), powerMonitor: new EventEmitter(), screen: {}, shell: loose({}),
    dialog: loose({ async showMessageBox(_, { message }) { messages.push(message); return { response: 1 } } }),
    safeStorage: { isEncryptionAvailable() { steps.push('vault'); return false } },
    session: { fromPartition: () => emitter({
      cookies: Object.assign(new EventEmitter(), { set: async () => {} }), webRequest: loose({ onBeforeSendHeaders(handler) { send = handler } }),
      preconnect: options => connections.push(options), fetch: async url => {
        if (url === origin + '/api/entitlements') checks.push('switcher')
        throw new Error('offline')
      }
    }) },
    Menu: loose({ buildFromTemplate: template => template, setApplicationMenu(template) { menu = template } }),
    nativeImage: { createFromPath: () => loose({}) }, Tray: function () { return loose({}) },
    BrowserWindow: Object.assign(function ({ backgroundColor }) {
      steps.push('window ' + backgroundColor)
      windows.push(emitter({ contentView: loose({}), getContentSize: () => [800, 600], isDestroyed: () => false, setTitle: title => titles.push(title) }))
      return windows[0]
    }, { getAllWindows: () => windows }),
    WebContentsView: function () {
      const view = loose({ webContents: contents(), setBackgroundColor(color) { this.color = color } })
      views.push(view)
      return view
    }
  }
  const load = Module._load
  Module._load = (id, ...rest) => id === 'electron' ? electron
    : id === 'electron-updater' ? { autoUpdater: emitter({ async checkForUpdates() { checks.push('updates') } }) } : load(id, ...rest)
  // On Linux only an AppImage updates itself.
  if (packaged) process.env.APPIMAGE = 'test'
  t.after(() => {
    app.emit('before-quit')
    Module._load = load
    delete require.cache[index]
    delete process.env.BLASTO_SHARED_ACCOUNTS_PATH
    delete process.env.APPIMAGE
    fs.rmSync(dir, { recursive: true, force: true })
  })
  require(index)
  await settle()
  const page = views[0].webContents
  const call = (name, value) => handlers['desktop:' + name]({ sender: page, senderFrame: page.mainFrame }, value)
  return {
    app, steps, checks, connections, share, titles, exits, messages, call, view: views[0], window: windows[0], cleared: () => cleared,
    bearer: () => new Promise(resolve => send({ url: origin + '/api/state', requestHeaders: {} },
      ({ requestHeaders }) => resolve(requestHeaders.Authorization))),
    preferences: () => menu[0].submenu.find(item => item.accelerator === 'CmdOrCtrl+,').click(),
    askForUpdates: async () => { menu[0].submenu.find(item => item.label === dictionaries.en.checkUpdates).click(); await settle() },
    paint: async () => { paint(); await settle() },
    finish: async () => { finish(); await settle() }
  }
}

test('the window and its outline come before the accounts, and the workspace comes last', async t => {
  const { steps, titles, exits, call, view, cleared, paint } = await launch(t, configured)
  assert.deepEqual(steps, ['window #1a1a19', shellURL])
  assert.equal(view.color, '#1a1a19')
  const model = await call('settings')
  assert.equal(model.mode, 'opening')
  assert.equal(await call('connect', 'https://other.tenant.test'), false)
  await paint()
  assert.deepEqual(steps, ['window #1a1a19', shellURL, 'vault', origin + '/'])
  assert.equal(titles[0], dictionaries.en.opening + ' · ' + dictionaries.en.appName)
  assert.equal(titles.at(-1), dictionaries.en.home + ' · ' + dictionaries.en.appName)
  // Back must not return to the outline.
  assert.equal(cleared(), 1)
  assert.deepEqual(exits, [])
})

test('the outline uses the saved language and theme', async t => {
  const { steps, titles, call, paint } = await launch(t, { ...configured, language: 'es', theme_preference: 'light' })
  const { language, strings, theme_preference } = await call('settings')
  assert.deepEqual([language, strings.opening, theme_preference], ['es', 'Abriendo…', 'light'])
  await paint()
  assert.equal(titles[0], 'Abriendo… · Blasto Bots Desktop')
  assert.equal(steps.at(-1), origin + '/')
})

test('sign-in shows when no account is saved', async t => {
  const { steps, call, paint } = await launch(t)
  await paint()
  assert.deepEqual(steps, ['window #1a1a19', shellURL, 'vault', shellURL])
  assert.equal((await call('settings')).mode, 'welcome')
})

test('a saved account opens its workspace, also when this app was not set up yet', async t => {
  for (const settings of [configured, undefined]) {
    await t.test(settings ? 'set up' : 'first start', async t => {
      const { steps, paint } = await launch(t, settings, { account: true })
      assert.deepEqual(steps.slice(1), [shellURL])
      await paint()
      assert.equal(steps.at(-1), origin + '/')
      assert.equal(steps.filter(step => step === shellURL).length, 1)
    })
  }
})

test('links and the menu wait until the accounts are read', async t => {
  for (const [name, settings, account] of [
    ['set up', configured, false], ['with a saved account', configured, true], ['first start with a saved account', undefined, true]
  ]) {
    await t.test(name, async t => {
      const { app, steps, paint } = await launch(t, settings, { account })
      app.emit('second-instance', {}, ['Bots', 'blasto-bots://help/docs'])
      await settle()
      assert.deepEqual(steps.slice(1), [shellURL])
      await paint()
      assert.equal(steps.at(-1), origin + '/#help/docs')
    })
    await t.test(name + ', Preferences', async t => {
      const { steps, preferences, call, paint } = await launch(t, settings, { account })
      preferences()
      await settle()
      assert.deepEqual(steps.slice(1), [shellURL])
      await paint()
      assert.equal(steps.at(-1), shellURL)
      assert.equal((await call('settings')).mode, 'settings')
    })
  }
})

test('Preferences chosen during a first start without an account opens after sign-in is ready', async t => {
  const { steps, preferences, call, paint } = await launch(t)
  preferences()
  await settle()
  assert.deepEqual(steps.slice(1), [shellURL])
  await paint()
  assert.equal(steps.at(-1), shellURL)
  assert.equal((await call('settings')).mode, 'settings')
})

test('a page that never finishes holds the accounts back for one second at most', async t => {
  const { steps } = await launch(t, configured)
  await wait(1100)
  await settle()
  assert.deepEqual(steps, ['window #1a1a19', shellURL, 'vault', origin + '/'])
})

test('quitting early stops the start, and recovery skips the outline', async t => {
  await t.test('quit', async t => {
    const { app, steps, exits, paint } = await launch(t, configured)
    app.emit('before-quit')
    await paint()
    assert.deepEqual(steps, ['window #1a1a19', shellURL])
    assert.deepEqual(exits, [])
  })
  await t.test('recovery', async t => {
    const { steps, call } = await launch(t, { ...configured, started: Date.now(), crashes: 2 })
    assert.deepEqual(steps, ['window #1a1a19', 'vault', shellURL])
    const { mode, safe } = await call('settings')
    assert.deepEqual([mode, safe], ['welcome', true])
  })
})

test('the switcher and the updates wait until the workspace page has loaded', async t => {
  for (const account of [false, true]) {
    await t.test(account ? 'with a saved account' : 'set up', async t => {
      const { steps, checks, paint, finish } = await launch(t, configured, { account, packaged: true })
      await paint()
      assert.equal(steps.at(-1), origin + '/')
      assert.deepEqual(checks, [])
      await finish()
      assert.deepEqual(checks, ['switcher', 'updates'])
    })
  }
})

test('a person can check for updates from the menu, and learns when this copy cannot update itself', async t => {
  await t.test('packaged', async t => {
    const { checks, messages, askForUpdates, paint, finish } = await launch(t, configured, { packaged: true })
    await paint()
    await finish()
    await askForUpdates()
    assert.deepEqual(checks, ['switcher', 'updates', 'updates'])
    assert.deepEqual(messages, [])
  })
  for (const [name, settings, packaged] of [['not packaged', configured, false],
    ['recovery', { ...configured, started: Date.now(), crashes: 2 }, true]])
    await t.test(name, async t => {
      const { checks, messages, askForUpdates, paint } = await launch(t, settings, { packaged })
      await paint()
      await askForUpdates()
      assert.ok(!checks.includes('updates'))
      assert.equal(messages.length, 1)
      assert.ok(messages[0].startsWith(dictionaries.en.updateUnavailable))
    })
})

test('the switcher and the updates start after ten seconds when the page does not load', async t => {
  await t.test('slow page', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { checks, paint, finish } = await launch(t, configured, { packaged: true })
    await paint()
    t.mock.timers.tick(9999)
    await settle()
    assert.deepEqual(checks, [])
    t.mock.timers.tick(1)
    await settle()
    assert.deepEqual(checks, ['switcher', 'updates'])
    // The page still refreshes the switcher when it loads after all.
    await finish()
    assert.deepEqual(checks, ['switcher', 'updates', 'switcher'])
  })
  await t.test('quit', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { app, checks, paint } = await launch(t, configured, { packaged: true })
    await paint()
    app.emit('before-quit')
    t.mock.timers.tick(10000)
    await settle()
    assert.deepEqual(checks, [])
  })
  await t.test('recovery', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { checks } = await launch(t, { ...configured, started: Date.now(), crashes: 2 }, { packaged: true })
    t.mock.timers.tick(10000)
    await settle()
    assert.deepEqual(checks, [])
  })
})

test('the connection to the saved workspace opens before its page loads', async t => {
  for (const [name, settings, urls] of [
    ['set up', configured, [origin]], ['not set up', undefined, []], ['signed out', { ...configured, configured: false }, []],
    ['recovery', { ...configured, started: Date.now(), crashes: 2 }, []]
  ]) {
    await t.test(name, async t => {
      const { connections, paint } = await launch(t, settings)
      assert.deepEqual(connections, urls.map(url => ({ url })))
      await paint()
      assert.equal(connections.length, urls.length)
    })
  }
})

test('the open page stays when another Blasto app renews the login', async t => {
  const { steps, window, share, bearer, call, preferences, paint } = await launch(t, configured, { account: true })
  const pages = () => steps.filter(step => step.startsWith(origin)).length
  const renew = async (accessToken, person = {}) => {
    share({ ...ada, ...person, tokens: { ...ada.tokens, accessToken, refreshToken: accessToken + '-refresh' } })
    window.emit('focus')
    await settle()
  }
  await paint()
  assert.deepEqual([pages(), await bearer()], [1, 'Bearer access'])
  await renew('second')
  assert.deepEqual([pages(), await bearer()], [1, 'Bearer second'])
  preferences()
  await renew('third')
  assert.deepEqual([pages(), await bearer()], [1, 'Bearer third'])
  assert.equal((await call('settings')).mode, 'settings')
  // The account of another person still opens its own page.
  await renew('other', { email: 'grace@tenant.test', sub: 'grace' })
  assert.deepEqual([pages(), await bearer()], [2, 'Bearer other'])
})
