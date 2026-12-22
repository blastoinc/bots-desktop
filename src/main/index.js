const electron = require('electron')
const { app, BrowserWindow, Menu, nativeTheme, ipcMain, dialog, shell, Notification, session, screen } = electron
const path = require('node:path')
const { workspace, trusted, preferences, guard, shellURL } = require('./security')
const links = require('./deep-links')
const { createStore, startup } = require('./store')
const { dictionaries, negotiate, translate, formatDateTime } = require('../shared/i18n')
const { discover } = require('./api')
const { notifyApproval } = require('./notifications')
const { remoteManager } = require('./remote')
const { createTray } = require('./tray')
const { install } = require('./menu')
const { updates } = require('./updater')

let main, store, remote, refreshTray, client
let safe = false
let quitting = false
let status = { online: false }
let pending
let mode = 'welcome'
const read = () => store.read()
const origin = () => read().workspaceUrl
const language = () => negotiate(read().language, app.getPreferredSystemLanguages())
const t = (key, args) => translate(language(), key, args)
const asset = name => path.join(__dirname, '../../assets', name)

function focus() {
  if (!main || main.isDestroyed()) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}
function dispatch(link) {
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
  focus()
  main.loadURL(shellURL).catch(error => {
    if (error.code !== 'ERR_ABORTED') console.error(error.code)
  })
}
function go(route = '/') {
  focus()
  if (safe || !read().configured) return
  mode = null
  main.loadURL(origin() + route).catch(() => {}) // did-fail-load handles recovery
}
function change(value) {
  store.save({ language: value })
  menus()
  if (mode) showShell(mode)
}
function menus() {
  const actions = {
    focus, go, t, settings: () => showShell('settings'), language: read().language,
    change, quit: () => app.quit()
  }
  install(Menu, actions)
  refreshTray(actions, origin(), status)
}
async function poll() {
  if (safe || !read().configured || quitting) return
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
    title: 'Blasto Bots Desktop', icon: asset('icon-256.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1f1e1d' : '#f7f6f2',
    webPreferences: preferences('persist:blasto')
  })
  guard(win.webContents, () => safe || !read().configured ? null : origin(), primary,
    url => shell.openExternal(url), value => {
      const link = links.parse(value)
      if (link) dispatch(link)
    })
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
      if (local) {
        if (event.sender !== main.webContents || frame.url !== shellURL || !mode) return false
      } else if (safe || !read().configured || !trusted(frame.url, origin())) return false
      return fn(value)
    })
  }
  handle('settings', true, snapshot)
  handle('preferences', true, ({ language, theme }) => {
    store.save({ language, theme })
    nativeTheme.themeSource = read().theme
    menus()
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
    store.reset()
    safe = false
    pending = null
    status = { online: false }
    nativeTheme.themeSource = 'system'
    menus()
    showShell('welcome')
  })
  handle('remote', false, id => remote.open(id))
  handle('focus', false, id => remote.open(id, true))
  handle('approval', false, id => {
    const source = origin()
    return notifyApproval(Notification, id, t, link => {
      if (source === origin() && read().configured) dispatch(link)
    })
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
  client = session.fromPartition('persist:blasto')
  client.setPermissionRequestHandler((_, __, callback) => callback(false))
  client.setPermissionCheckHandler(() => false)
  // Also cover history traversals, which can bypass will-navigate.
  client.webRequest.onBeforeRequest((details, done) => {
    if (details.resourceType !== 'mainFrame') return done({})
    const local = details.url === shellURL && details.webContentsId === main?.webContents.id && !!mode
    const allowed = !safe && read().configured && trusted(details.url, origin())
    done({ cancel: !local && !allowed })
  })
  main = windowFor(true)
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
    if (top && code !== -3 && !mode && !quitting && trusted(url, origin())) showShell('offline')
  })
  main.webContents.on('render-process-gone', () => {
    if (quitting) return
    if (safe) return app.exit(1)
    app.relaunch()
    app.exit(1)
  })
  app.on('activate', focus)
  const prepareQuit = () => { quitting = true }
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
        type: 'info', message: t(message), buttons: [t(action), t('later')], cancelId: 1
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
