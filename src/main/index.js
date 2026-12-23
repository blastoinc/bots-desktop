const electron = require('electron')
const { app, BrowserWindow, Menu, nativeTheme, ipcMain, dialog, shell, Notification, session, screen } = electron
const path = require('node:path')
const { workspace, trusted, preferences, guard, shellURL } = require('./security')
const help = require('./help')
const links = require('./deep-links')
const { createStore, createVault, startup } = require('./store')
const { dictionaries, systemLanguage, translate, formatDateTime } = require('../shared/i18n')
const { discover } = require('./api')
const { notifyApproval } = require('./notifications')
const { remoteManager } = require('./remote')
const { createTray } = require('./tray')
const { install, contextMenu } = require('./menu')
const { updates } = require('./updater')

const { partition, workspaceRequest, syncHeaders, themePayload } = require('./session')
const { installDownloads } = require('./downloads')
const { authManager } = require('./auth')
const { loginPath, createRequest, ssoManager } = require('./sso')

let auth, sso
let main, store, remote, refreshTray, client
let safe = false
let quitting = false
let status = { online: false }
let pending
let mode = 'welcome'
const read = () => store.read()
const origin = () => read().workspaceUrl
const language = () => systemLanguage(app, read().language)
const t = (key, args) => translate(language(), key, args)
const now = () => formatDateTime(language(), new Date())
const activeOrigin = () => safe || !read().configured ? null : origin()
const isWorkspace = contents => contents && !contents.isDestroyed() && trusted(contents.getURL(), activeOrigin())
const asset = name => path.join(__dirname, '../../assets', name)

function focus() {
  if (!main || main.isDestroyed()) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}
function dispatch(link) {
  if (link.kind === 'auth') return sso?.receive(link.data) || auth?.receive(link.data)
  if (!main) {
    pending = link
    return
  }
  focus()
  if (link.kind === 'settings') return showShell('settings')
  if (safe || !read().configured) {
    pending = link
    return
  }
  if (link.kind === 'remote') remote.open(link.id)
  else go(link.path)
}
function showShell(page) {
  mode = page
  updateTitle(main)
  focus()
  main.loadURL(shellURL).catch(error => {
    if (error.code !== 'ERR_ABORTED') console.error(error.code)
  })
}
function go(route = '/') {
  focus()
  if (safe || !read().configured) return
  mode = null
  updateTitle(main)
  main.loadURL(help.navigationURL(origin(), main.webContents.getURL(), route)).catch(() => {}) // did-fail-load handles recovery
}
function change(value) {
  store.save({ language: value })
  menus()
  syncLocale()
}
function updateTitle(win) {
  win.setTitle(t(win === main ? mode || 'home' : 'remote') + ' · ' + t('appName'))
}
function syncLocale() {
  for (const win of BrowserWindow.getAllWindows()) {
    updateTitle(win)
    win.webContents.send('desktop:locale', language())
  }
}
function syncTheme() {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('desktop:theme', themePayload(nativeTheme))
  }
}
function navigate(key) {
  const contents = BrowserWindow.getFocusedWindow()?.webContents
  if (!contents) return
  const history = contents.navigationHistory
  if (key === 'back' && history.canGoBack()) history.goBack()
  if (key === 'forward' && history.canGoForward()) history.goForward()
  if (key === 'find') contents.send('desktop:find', { find: t('find'), next: t('next'), close: t('close') })
}
function menus() {
  const actions = {
    focus, go, t, navigate, settings: () => showShell('settings'), language: read().language,
    change, quit: () => app.quit(), sso: sso.enabled() && { signIn, signOut }
  }
  install(Menu, actions)
  refreshTray(actions, origin(), status)
}
function ssoMessage(key) {
  focus()
  dialog.showMessageBox(main, { type: 'warning', message: t(key), buttons: [t('close')] }).catch(() => {})
}
/** Signs in through the system browser, whose Core session all Blasto apps share, or else in this window. */
async function signIn(method) {
  const source = activeOrigin()
  const started = await sso.signIn(method)
  if (started !== false || !source || source !== activeOrigin()) return !!started
  if (!sso.enabled()) {
    ssoMessage('ssoFailed')
    return false
  }
  sso.forget()
  go(loginPath)
  return true
}
async function signOut() {
  const source = activeOrigin()
  if (!source) return
  remote.clear()
  // The first call drops the token at once, so the second ends a session made in this window.
  const results = await Promise.all([sso.signOut(), client.fetch(source + '/api/logout', {
    method: 'POST', redirect: 'error', credentials: 'include', signal: AbortSignal.timeout(10000)
  }).then(response => response.ok, () => false)])
  if (source !== activeOrigin()) return
  go()
  if (results.includes(false)) ssoMessage('ssoSignOutFailed')
}
async function poll() {
  if (safe || !read().configured || quitting) return
  sso.find().catch(() => {})
  const target = origin()
  const result = await discover(target, client.fetch.bind(client))
  if (!quitting && !safe && read().configured && origin() === target) {
    status = result
    menus()
  }
}
function windowFor(primary) {
  const bounds = read().bounds
  const visible = bounds && screen.getAllDisplays().some(({ workArea: a }) =>
    bounds.x + bounds.width > a.x + 80 && bounds.x < a.x + a.width - 80 &&
    bounds.y >= a.y && bounds.y < a.y + a.height - 40)
  const win = new BrowserWindow({
    width: 1160, height: 800, minWidth: 640, minHeight: 480,
    ...(primary && visible ? bounds : {}),
    title: t('appName'), icon: asset('icon-256.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1f1e1d' : '#f7f6f2',
    webPreferences: preferences(partition)
  })
  const contents = win.webContents
  win.on('page-title-updated', event => event.preventDefault())
  contents.on('did-finish-load', () => {
    updateTitle(win)
    contents.send('desktop:locale', language())
    contents.send('desktop:theme', themePayload(nativeTheme))
  })
  contents.on('context-menu', (_, params) => {
    Menu.buildFromTemplate(contextMenu(contents, params, t, electron.clipboard)).popup({ window: win })
  })
  guard(contents, activeOrigin, primary,
    url => shell.openExternal(url), value => {
      const link = links.parse(value)
      if (link) dispatch(link)
    }, url => {
      const match = /^\/remote\/([a-zA-Z0-9_-]{1,128})$/.exec(new URL(url).pathname)
      if (!match) return false
      remote.open(match[1], false, url)
      return true
    }, url => primary && sso.allows(url))
  return win
}
function snapshot() {
  const { language: preference, theme, workspaceUrl, recentWorkspaces } = read()
  return { preference, theme, workspaceUrl, recentWorkspaces, safe, mode,
    language: language(), strings: dictionaries[language()] }
}
function bindIPC() {
  function handle(name, local, fn) {
    ipcMain.handle('desktop:' + name, (event, value) => {
      const frame = event.senderFrame
      if (!frame || frame !== event.sender.mainFrame) return false
      if (local || (name === 'search' && frame.url === shellURL)) {
        if (event.sender !== main.webContents || frame.url !== shellURL || !mode) return false
      } else if (safe || !read().configured || !trusted(frame.url, origin())) return false
      return fn(value, frame, event.sender)
    })
  }
  handle('search', false, (text, frame, sender) => {
    if (typeof text !== 'string' || text.length > 1024) return false
    if (text) sender.findInPage(text)
    else sender.stopFindInPage('keepSelection')
    return true
  })
  handle('oauth', false, async (method, frame, sender) => {
    if (sender !== main.webContents) return false
    return await sso.find().catch(() => null) ? signIn(method) : auth.start(frame, method)
  })
  handle('settings', true, snapshot)
  handle('preferences', true, ({ language, theme }) => {
    const previous = read()
    store.save({ language, theme })
    if (previous.theme !== read().theme) {
      nativeTheme.themeSource = read().theme
      syncTheme()
    }
    menus()
    if (previous.language !== read().language) syncLocale()
    return snapshot()
  })
  handle('check', true, async value => {
    const target = workspace(value)
    if (!target) return { message: t('invalid') }
    const result = await discover(target, client.fetch.bind(client))
    return { message: result.online ? t('checked', {
      time: formatDateTime(language(), new Date()), count: result.capabilities.length
    }) : t('failed') }
  })
  handle('connect', true, value => {
    const target = workspace(value)
    if (!target) return false
    if (target !== origin()) {
      remote.clear()
      sso.forget()
      store.save({ coreOrigin: null, ssoClientId: null })
      pending = null
      status = {}
    }
    store.save({ configured: true, workspaceUrl: target, recentWorkspaces: [target, ...read().recentWorkspaces] })
    safe = false
    menus()
    setImmediate(() => {
      const link = pending
      pending = null
      if (!link || link.kind === 'remote') go()
      if (link) dispatch(link)
      poll()
    })
    return true
  })
  handle('reset', true, () => {
    remote.clear()
    sso.forget()
    store.reset()
    safe = false
    pending = null
    status = { online: false }
    nativeTheme.themeSource = 'system'
    syncLocale()
    menus()
    showShell('welcome')
  })
  handle('helpDocs', false, () => go(help.docs))
  handle('helpAssistant', false, () => go(help.assistant))
  handle('remote', false, id => remote.open(id))
  handle('focus', false, id => remote.open(id, true))
  handle('approval', false, id => {
    const source = origin()
    return notifyApproval(Notification, id, t, link => {
      if (source === origin() && read().configured) dispatch(link)
    }, now())
  })
}
function ready() {
  app.setAppUserModelId('dev.blasto.bots.desktop')
  store = createStore(path.join(app.getPath('userData'), 'settings.json'))
  const boot = startup(read())
  store.save(boot)
  safe = boot.safe
  setTimeout(() => store.save({ started: null, crashes: 0 }), 30000).unref()
  nativeTheme.themeSource = read().theme
  client = session.fromPartition(partition)
  sso = ssoManager({
    origin: activeOrigin, settings: read, language, request: createRequest(electron.net),
    launch: url => shell.openExternal(url), changed: menus,
    vault: createVault(path.join(app.getPath('userData'), 'core-session'), electron.safeStorage),
    done(ok) {
      if (!ok) return ssoMessage('ssoFailed')
      go()
      poll()
    }
  })
  syncHeaders(client, origin, language, sso.token)
  installDownloads(client, electron, t, now, isWorkspace)
  auth = authManager(language, url => shell.openExternal(url), focus)
  nativeTheme.on('updated', syncTheme)
  const microphone = new WeakMap()
  client.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    permission === 'media' && details.mediaType === 'audio' && isWorkspace(contents) &&
    microphone.get(contents) === contents.mainFrame && trusted(requestingOrigin, activeOrigin()))
  client.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission !== 'media' || !details.isMainFrame || !isWorkspace(contents) ||
        !trusted(details.requestingUrl, activeOrigin()) || details.mediaTypes?.join() !== 'audio') {
      return callback(false)
    }
    const source = origin()
    const frame = contents.mainFrame
    dialog.showMessageBox(BrowserWindow.fromWebContents(contents), {
      message: t('mic', { host: new URL(source).host }), buttons: [t('deny'), t('allow')], cancelId: 0
    }).then(({ response }) => {
      const allowed = response === 1 && source === activeOrigin() && isWorkspace(contents) &&
        contents.mainFrame === frame
      if (allowed) microphone.set(contents, frame)
      else microphone.delete(contents)
      callback(allowed)
    }, () => callback(false))
  })
  // Also cover history traversals, which can bypass will-navigate.
  client.webRequest.onBeforeRequest((details, done) => {
    if (details.resourceType === 'webSocket') return done({ cancel: !workspaceRequest(details.url, activeOrigin()) })
    // HTTPS event streams are subresources, never top-level navigations.
    if (details.resourceType !== 'mainFrame') return done({})
    const local = details.url === shellURL && details.webContentsId === main?.webContents.id && !!mode
    const allowed = !safe && read().configured && trusted(details.url, origin())
    const core = details.webContentsId === main?.webContents.id && sso.allows(details.url)
    // The web client opens this page after its own sign-out, so end the desktop session with it.
    if (core && new URL(details.url).pathname === '/logout') sso.signOut()
    done({ cancel: !local && !allowed && !core })
  })
  main = windowFor(true)
  main.webContents.on('will-navigate', (event, url) => {
    if (!trusted(url, activeOrigin()) || new URL(url).pathname !== loginPath) return
    event.preventDefault()
    signIn()
  })
  main.webContents.on('did-start-navigation', (event, details, inPlace, top) => {
    if ((event.isMainFrame ?? details?.isMainFrame ?? top) &&
        !(event.isSameDocument ?? details?.isSameDocument ?? inPlace)) auth.cancel()
  })
  remote = remoteManager(() => windowFor(false), origin)
  refreshTray = createTray(electron, asset('tray-icon.png'), focus)
  bindIPC()
  menus()
  main.on('close', event => {
    store.save({ bounds: main.getNormalBounds() })
    if (!quitting) {
      event.preventDefault()
      main.hide()
    }
  })
  main.webContents.on('did-fail-load', (_, code, description, url, top) => {
    if (top && code !== -3 && !mode && !quitting && (trusted(url, origin()) || sso.allows(url))) showShell('offline')
  })
  main.webContents.on('render-process-gone', () => {
    if (quitting) return
    if (safe) return app.exit(1)
    app.relaunch()
    app.exit(1)
  })
  app.on('activate', focus)
  const prepareQuit = () => { quitting = true; auth.cancel(); sso.cancel() }
  app.on('before-quit', prepareQuit)
  // On macOS the native updater closes windows before app's before-quit.
  if (process.platform === 'darwin') electron.autoUpdater.on('before-quit-for-update', prepareQuit)
  app.on('will-quit', () => store.save({ started: null, crashes: 0 }))
  const initial = pending
  if (initial?.kind === 'settings') pending = null
  if (safe || !read().configured) showShell('welcome')
  else {
    pending = null
    if (!initial || initial.kind === 'remote') go()
    if (initial) dispatch(initial)
    poll()
  }
  setInterval(poll, 60000).unref()
  if (!safe && app.isPackaged && (process.platform !== 'linux' || process.env.APPIMAGE)) {
    updates(require('electron-updater').autoUpdater, async (message, action) => {
      const result = await dialog.showMessageBox(main, {
        type: 'info', message: t('timed', { message: t(message), time: now() }), buttons: [t(action), t('later')], cancelId: 1
      })
      return result.response === 0
    })
  }
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  links.register(app, dispatch, focus)
  app.whenReady().then(ready).catch(error => {
    console.error(error)
    app.exit(1)
  })
}
