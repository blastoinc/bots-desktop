const electron = require('electron')
const { app, BrowserWindow, Menu, nativeTheme, ipcMain, dialog, shell, Notification, session, screen } = electron
const path = require('node:path')
const { workspaceOrigin, trusted, preferences, guard, shellURL, normalizeBlastoUrl } = require('./security')
const help = require('./help')
const links = require('./deep-links')
const { createStore, createVault, startup } = require('./store')
const { createSharedAccounts } = require('./accounts')
const { dictionaries, systemLanguage, translate, formatDateTime } = require('../shared/i18n')
const { discover } = require('./api')
const { notifyApproval } = require('./notifications')
const { remoteManager } = require('./remote')
const { createTray } = require('./tray')
const { install, contextMenu } = require('./menu')
const { updates } = require('./updater')

const { partition, workspaceRequest, syncHeaders, themePayload } = require('./session')
const { canvasColor } = require('../shared/theme')
const { readProfileTheme, writeProfileTheme, themeCookie, cookieTheme } = require('./theme')
const { installDownloads } = require('./downloads')
const { authManager } = require('./auth')
const { loginPath, createRequest, ssoManager } = require('./sso')
const { createQrAuth, jsonRequest } = require('./qr')

const { mountHeader } = require('./header')
const { createSwitcher } = require('./switcher')

let page, pageView, switcher, updateHeader
let auth, sso, accounts
let main, store, remote, refreshTray, client
let addingAccount = false
let preserveSharedAccount = false
let signingOutAll = false
let adoptedShared = false
let qrAuth, qrPending, linkPending
let safe = false
let update
let quitting = false
let status = { online: false }
let pending
// 'opening' until the accounts are read, then the name of a local screen, or null for the workspace.
let mode = 'opening'
const read = () => store.read()
const origin = () => read().workspaceUrl
const language = () => systemLanguage(app, read().language)
const t = (key, args) => translate(language(), key, args)
const now = () => formatDateTime(language(), new Date())
const activeOrigin = () => safe || addingAccount || !read().configured ? null : origin()
const isWorkspace = contents => contents && !contents.isDestroyed() && trusted(contents.getURL(), activeOrigin())
const asset = name => path.join(__dirname, '../../assets', name)

function focus() {
  if (!main || main.isDestroyed()) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}
function receiveOrigin(target) {
  if (safe) return
  if (target === activeOrigin() && !mode && isWorkspace(page)) return
  if (target !== activeOrigin() && dialog.showMessageBoxSync(main, {
    message: t('switchWorkspace', { origin: target }), buttons: [t('close'), t('connect')], cancelId: 0
  }) !== 1) return
  connect(target)
}
function dispatch(link) {
  if (link.kind === 'auth') return sso?.receive(link.data) || auth?.receive(link.data)
  focus()
  if (!sso) {
    pending = link
    return
  }
  if (link.kind === 'open') return receiveOrigin(link.origin)
  if (link.kind === 'settings') return showShell('settings')
  if (safe || !read().configured) {
    pending = link
    return
  }
  // Loading the page again would close the open chat, so a link to one item only brings the workspace forward.
  if (link.id && !mode && isWorkspace(page)) return
  go(link.path)
}
/** Shows the outline of the workspace while the accounts are read. A slow disk must not hold them back for long. */
function showOutline() {
  return Promise.race([
    page.loadURL(shellURL).catch(() => {}), new Promise(resolve => setTimeout(resolve, 1000))
  ]).then(() => new Promise(resolve => setImmediate(resolve))) // The outline still asks for its language.
}
/** Runs background checks once the workspace page has loaded, or after ten seconds, so they never compete with it. */
function afterLoad(run) {
  const timer = setTimeout(start, 10000).unref()
  const check = () => { if (!mode && isWorkspace(page)) start() }
  function start() {
    clearTimeout(timer)
    page.off('did-finish-load', check)
    if (!quitting) run()
  }
  page.on('did-finish-load', check)
}
function showShell(name) {
  mode = name
  updateHeader()
  updateTitle(main)
  focus()
  page.loadURL(shellURL).catch(error => {
    if (error.code !== 'ERR_ABORTED') console.error(error.code)
  })
}
function go(route = '/') {
  focus()
  if (!sso) pending = { kind: 'view', path: route }
  if (!sso || safe || !read().configured) return
  mode = null
  updateTitle(main)
  page.loadURL(help.navigationURL(origin(), page.getURL(), route)).catch(() => {}) // did-fail-load handles recovery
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
  updateHeader()
  for (const win of BrowserWindow.getAllWindows()) {
    updateTitle(win)
    const contents = win === main ? page : win.webContents
    contents.send('desktop:locale', language())
  }
}
function currentTheme() {
  return themePayload(nativeTheme, read().theme_preference)
}
function paintWindows() {
  const color = canvasColor(read().theme_preference, nativeTheme.shouldUseDarkColors)
  pageView?.setBackgroundColor(color)
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.setBackgroundColor(color)
  }
}
function applyThemePreference(value, fromWeb = false) {
  nativeTheme.themeSource = value
  paintWindows()
  syncTheme()
  if (!fromWeb) shareTheme()
}
/** Gives the web client this choice, so the next page starts with it and its theme control agrees. */
function shareTheme() {
  const source = activeOrigin()
  if (source) client.cookies.set(themeCookie(source, read().theme_preference)).catch(() => {})
}
function syncTheme() {
  const detail = currentTheme()
  for (const win of BrowserWindow.getAllWindows()) {
    const contents = win === main ? page : win.webContents
    contents.send('desktop:theme', detail)
  }
}
async function pullProfileTheme() {
  const source = activeOrigin()
  if (!source || !client) return
  const profile = await readProfileTheme(source, client.fetch.bind(client))
  if (!profile?.synced || source !== activeOrigin()) return
  if (profile.theme_preference === read().theme_preference) return
  store.save({ theme_preference: profile.theme_preference, theme: profile.theme_preference })
  applyThemePreference(read().theme_preference)
}
async function pushProfileTheme(theme_preference) {
  const source = activeOrigin()
  if (!source || !client) return false
  const profile = await writeProfileTheme(source, client.fetch.bind(client), theme_preference)
  return profile?.synced === true
}
function navigate(key) {
  const focused = BrowserWindow.getFocusedWindow()
  const contents = focused === main ? page : focused?.webContents
  if (!contents) return
  const history = contents.navigationHistory
  if (key === 'back' && history.canGoBack()) history.goBack()
  if (key === 'forward' && history.canGoForward()) history.goForward()
  if (key === 'find') contents.send('desktop:find', { find: t('find'), next: t('next'), close: t('close') })
}
function menus() {
  const actions = {
    focus, go, t, navigate, settings: () => dispatch({ kind: 'settings' }), language: read().language,
    change, quit: () => app.quit(), update: () => { focus(); checkUpdates(true) }, sso: sso?.enabled() && { signIn, signOut }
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
  preserveSharedAccount = true
  sso.forget()
  preserveSharedAccount = false
  go(loginPath)
  return true
}
async function signOut() {
  const source = activeOrigin()
  if (!source) return
  switcher.clear()
  remote.clear()
  const current = accounts?.active()
  // The first call drops the token at once, so the second ends a session made in this window.
  const results = await Promise.all([sso.signOut(), client.fetch(source + '/api/logout', {
    method: 'POST', redirect: 'error', credentials: 'include', signal: AbortSignal.timeout(10000)
  }).then(response => response.ok, () => false)])
  dropSharedAccount(current)
  if (source !== activeOrigin()) return
  go()
  if (results.includes(false)) ssoMessage('ssoSignOutFailed')
}
function dropSharedAccount(account = accounts?.active()) {
  if (account) accounts.remove(account.id)
}
async function poll() {
  if (safe || !read().configured || quitting) return
  sso.find().catch(() => {})
  const target = origin()
  const result = await discover(target, client.fetch.bind(client))
  if (!quitting && !safe && read().configured && origin() === target) {
    status = result
    menus()
    if (result.online) pullProfileTheme().catch(() => {})
  }
}
function windowFor(primary) {
  const bounds = read().bounds
  const visible = bounds && screen.getAllDisplays().some(({ workArea: a }) =>
    bounds.x + bounds.width > a.x + 80 && bounds.x < a.x + a.width - 80 &&
    bounds.y >= a.y && bounds.y < a.y + a.height - 40)
  const backgroundColor = canvasColor(read().theme_preference, nativeTheme.shouldUseDarkColors)
  const win = new BrowserWindow({
    width: 1160, height: 800, minWidth: 640, minHeight: 480,
    ...(primary && visible ? bounds : {}),
    title: t('appName'), icon: asset('icon-256.png'), backgroundColor,
    webPreferences: preferences(partition, read().theme_preference)
  })
  let contents = win.webContents
  if (primary) {
    pageView = new electron.WebContentsView({ webPreferences: preferences(partition, read().theme_preference) })
    pageView.setBackgroundColor(backgroundColor)
    win.contentView.addChildView(pageView)
    page = pageView.webContents
    contents = page
    updateHeader = mountHeader(electron, win, pageView, switcher, () => ({
      active: !mode && isWorkspace(page), language: language(), strings: dictionaries[language()],
      theme: read().theme_preference, accounts: accounts?.snapshot(),
      accountActions: {
        activate: switchAccount, add: addAccount, signOut: signOutAccount, signOutAll: signOutAllAccounts,
        linkQr: startLinkQr, linkQrStatus: pollLinkQr, linkQrCancel: () => { linkPending = null; return true }
      }
    }))
    win.on('focus', () => {
      if (!sso) return
      switcher.refresh('focus')
      restoreSharedLogin('focus')
    })
  }
  win.on('page-title-updated', event => event.preventDefault())
  contents.on('did-finish-load', () => {
    if (primary) {
      updateHeader()
      if (isWorkspace(contents)) switcher.refresh('load')
      contents.focus()
    }
    updateTitle(win)
    contents.send('desktop:locale', language())
    contents.send('desktop:theme', currentTheme())
  })
  contents.on('context-menu', (_, params) => {
    Menu.buildFromTemplate(contextMenu(contents, params, t, electron.clipboard)).popup({ window: win })
  })
  guard(contents, activeOrigin, primary,
    url => shell.openExternal(url), value => {
      const link = links.parse(value)
      if (link && link.kind !== 'open') dispatch(link)
    }, url => {
      const match = /^\/remote\/([a-zA-Z0-9_-]{1,128})$/.exec(new URL(url).pathname)
      if (!match) return false
      remote.open(match[1], false, url)
      return true
    }, url => primary && !!sso?.allows(url))
  return win
}
function snapshot() {
  const { language: preference, theme, theme_preference, workspaceUrl, lastBlastoUrl, recentWorkspaces } = read()
  return { preference, theme, theme_preference, workspaceUrl, lastBlastoUrl, recentWorkspaces, safe, mode,
    language: language(), strings: dictionaries[language()] }
}
function sessionFromAccount(account) {
  if (!account?.tokens?.accessToken || !account.coreUrl) return null
  return {
    workspace: account.baseUrl, issuer: account.coreUrl, clientId: account.clientId || read().ssoClientId,
    tokenUrl: account.tokenUrl || account.coreUrl + '/token', logoutUrl: account.logoutUrl || account.coreUrl + '/logout',
    sub: account.sub || account.email, email: account.email, displayName: account.displayName, avatarUrl: account.avatarUrl,
    access: account.tokens.accessToken, refresh: account.tokens.refreshToken, idToken: account.tokens.idToken || null,
    expires: account.tokens.expiresAt || 0
  }
}
function newerTokens(active) {
  try {
    const account = accounts.find(active)
    if (!account) return null
    const next = sessionFromAccount(account)
    if (!next?.refresh || next.refresh === active.refresh || !(next.expires > active.expires)) return undefined
    const { access, refresh, idToken, expires, clientId } = next
    return { access, refresh, idToken, expires, clientId }
  } catch { return undefined }
}
function rememberSession(session, makeActive = true) {
  if (!session?.access || !accounts) return
  accounts.upsert({
    baseUrl: session.workspace, coreUrl: session.issuer, email: session.email || session.sub,
    displayName: session.displayName, avatarUrl: session.avatarUrl, sub: session.sub,
    clientId: session.clientId, tokenUrl: session.tokenUrl, logoutUrl: session.logoutUrl,
    tokens: {
      accessToken: session.access, refreshToken: session.refresh, expiresAt: session.expires, idToken: session.idToken
    }
  }, makeActive)
}
function applyAccount(account) {
  if (!account) return false
  addingAccount = false
  if (account.baseUrl !== origin() || !read().configured) connect(account.baseUrl)
  else {
    store.save({ configured: true, lastBlastoUrl: account.baseUrl, coreOrigin: account.coreUrl })
  }
  const session = sessionFromAccount(account)
  if (session) {
    sso.adopt(session)
    adoptedShared = true
  }
  return true
}
function clearAdoptedSharedLogin() {
  if (!adoptedShared) return false
  adoptedShared = false
  sso.forget()
  store.save({ configured: false })
  showShell('welcome')
  updateHeader?.()
  return true
}
function restoreSharedLogin() {
  if (safe || addingAccount || signingOutAll || !accounts) return false
  accounts.load()
  const account = accounts.active()
  if (!account) return clearAdoptedSharedLogin()
  if (read().configured && origin() && origin() !== account.baseUrl) return false
  const current = sso.session()
  if (read().configured && origin() === account.baseUrl && current?.access === account.tokens.accessToken) {
    if (account.id !== accounts.snapshot().activeAccountId) accounts.activate(account.id)
    adoptedShared = true
    return true
  }
  // Another Blasto app renewed the login of the person who is signed in here, so the open page stays.
  if (current && (mode === 'settings' || (!mode && isWorkspace(page))) && accounts.find(current)?.id === account.id) {
    return sso.adopt(sessionFromAccount(account))
  }
  applyAccount(account)
  go()
  poll()
  updateHeader?.()
  return true
}
async function switchAccount(id) {
  const account = accounts.activate(id)
  if (!account) return false
  applyAccount(account)
  go()
  poll()
  updateHeader?.()
  return true
}
function addAccount() {
  addingAccount = true
  sso.cancel()
  showShell('welcome')
  updateHeader?.()
  return true
}
async function signOutAccount() {
  await signOut()
  const next = accounts.active()
  if (next) {
    applyAccount(next)
    go()
    poll()
  } else {
    store.save({ configured: false })
    showShell('welcome')
  }
  updateHeader?.()
  return true
}
async function signOutAllAccounts() {
  signingOutAll = true
  const saved = [...(accounts?.snapshot().accounts || [])]
  for (const account of saved) {
    applyAccount(account)
    await signOut()
  }
  accounts.clear()
  adoptedShared = false
  preserveSharedAccount = true
  sso.forget()
  preserveSharedAccount = false
  store.save({ configured: false })
  signingOutAll = false
  showShell('welcome')
  updateHeader?.()
  return true
}
async function startApproveQr(value) {
  const target = normalizeBlastoUrl(value)
  if (!target) return { ok: false, message: t('invalid') }
  store.save({ lastBlastoUrl: target })
  connect(target)
  const resolved = await qrAuth.resolve(target, read().coreOrigin)
  if (!resolved) return { ok: false, message: t('ssoUnavailable') }
  store.save({ coreOrigin: resolved.coreUrl })
  try {
    const created = await qrAuth.create(resolved.coreUrl, 'approve')
    qrPending = { ...created, workspace: resolved.workspace, provider: resolved.provider }
    return { ok: true, svg: created.svg, payload: created.payload, expiresAt: created.expiresAt }
  } catch {
    qrPending = null
    return { ok: false, message: t('qrFailed') }
  }
}
async function pollApproveQr() {
  if (!qrPending) return { ok: false }
  if (Date.now() > qrPending.expiresAt) return { ok: true, status: 'expired' }
  try {
    const { ssoClientId: clientId } = read()
    const data = await qrAuth.status(qrPending.coreUrl, qrPending.challengeId, qrPending.pollToken, clientId)
    const state = data.status || data.state
    if (state !== 'approved') return { ok: true, status: state || 'pending' }
    const session = qrAuth.sessionFromStatus(data, {
      workspace: qrPending.workspace, coreUrl: qrPending.coreUrl,
      clientId, tokenUrl: qrPending.provider.tokenUrl, logoutUrl: qrPending.provider.logoutUrl
    })
    if (!session || !sso.adopt(session)) return { ok: false, message: t('ssoFailed') }
    rememberSession(session)
    adoptedShared = true
    qrPending = null
    addingAccount = false
    switcher.clear()
    go()
    poll()
    pullProfileTheme().catch(() => {})
    updateHeader?.()
    return { ok: true, signedIn: true, status: 'approved' }
  } catch {
    return { ok: false, message: t('qrFailed') }
  }
}
async function startLinkQr() {
  const account = accounts.active()
  const coreUrl = account?.coreUrl || read().coreOrigin
  if (!coreUrl) return { ok: false, message: t('ssoUnavailable') }
  const access = await sso.token()
  try {
    const created = await qrAuth.create(coreUrl, 'link', access)
    linkPending = created
    return { ok: true, svg: created.svg, payload: created.payload, expiresAt: created.expiresAt }
  } catch {
    linkPending = null
    return { ok: false, message: t('qrFailed') }
  }
}
async function pollLinkQr() {
  if (!linkPending) return { ok: false }
  if (Date.now() > linkPending.expiresAt) return { ok: true, status: 'expired' }
  if (!linkPending.challengeId || !linkPending.pollToken) return { ok: true, status: 'pending' }
  try {
    const data = await qrAuth.status(linkPending.coreUrl, linkPending.challengeId, linkPending.pollToken)
    return { ok: true, status: data.status || data.state || 'pending' }
  } catch {
    return { ok: true, status: 'pending' }
  }
}
async function passwordSignIn(value) {
  const target = normalizeBlastoUrl(value?.url)
  const username = typeof value?.username === 'string' ? value.username.trim() : ''
  const password = typeof value?.password === 'string' ? value.password : ''
  if (!target || !username || username.length > 320 || !password || password.length > 1024) {
    return { ok: false, message: t('invalid') }
  }
  store.save({ lastBlastoUrl: target })
  connect(target)
  try {
    const response = await client.fetch(target + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ username, password })
    })
    if (!response.ok) return { ok: false, message: t('passwordFailed') }
    addingAccount = false
    go()
    poll()
    updateHeader?.()
    return { ok: true }
  } catch {
    return { ok: false, message: t('failed') }
  }
}
function connect(target) {
  if (target !== origin()) {
    switcher.clear()
    remote.clear()
    preserveSharedAccount = true
    sso.forget()
    preserveSharedAccount = false
    adoptedShared = false
    store.save({ coreOrigin: null, ssoClientId: null })
    pending = null
    status = {}
  }
  store.save({ configured: true, workspaceUrl: target, lastBlastoUrl: target, recentWorkspaces: [target, ...read().recentWorkspaces] })
  addingAccount = false
  safe = false
  shareTheme()
  menus()
  setImmediate(() => {
    const link = pending
    pending = null
    if (link) dispatch(link)
    else go()
    poll()
    pullProfileTheme().catch(() => {})
  })
  return true
}
function bindIPC() {
  function handle(name, local, fn) {
    ipcMain.handle('desktop:' + name, (event, value) => {
      const frame = event.senderFrame
      if (!frame || frame !== event.sender.mainFrame) return false
      if (local || (name === 'search' && frame.url === shellURL)) {
        if (event.sender !== page || frame.url !== shellURL || !mode || (!sso && name !== 'settings')) return false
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
    if (sender !== page) return false
    return await sso.find().catch(() => null) ? signIn(method) : auth.start(frame, method)
  })
  handle('settings', true, snapshot)
  handle('preferences', true, async ({ language, theme, theme_preference }) => {
    const previous = read()
    const next = theme_preference ?? theme
    store.save({ language, theme: next, theme_preference: next })
    if (previous.theme_preference !== read().theme_preference) applyThemePreference(read().theme_preference)
    menus()
    if (previous.language !== read().language) syncLocale()
    const synced = previous.theme_preference === read().theme_preference
      ? undefined : await pushProfileTheme(read().theme_preference)
    return { ...snapshot(), synced }
  })
  handle('check', true, async value => {
    const target = normalizeBlastoUrl(value)
    if (!target) return { ok: false, message: t('invalid') }
    store.save({ lastBlastoUrl: target })
    const result = await discover(target, client.fetch.bind(client))
    return { ok: result.online, message: t(result.online ? 'checked' : 'failed') }
  })
  handle('connect', true, value => {
    const target = normalizeBlastoUrl(value)
    if (target) store.save({ lastBlastoUrl: target })
    return !!target && connect(target)
  })
  handle('signIn', true, async value => {
    const target = normalizeBlastoUrl(value)
    if (!target) return { ok: false, message: t('invalid') }
    store.save({ lastBlastoUrl: target })
    connect(target)
    const started = await signIn()
    if (started) return { ok: true }
    if (!sso.enabled()) return { ok: false, message: t('ssoUnavailable') }
    return { ok: false, message: t('ssoFailed') }
  })
  handle('qrStart', true, startApproveQr)
  handle('qrStatus', true, pollApproveQr)
  handle('qrCancel', true, () => { qrPending = null; return true })
  handle('passwordSignIn', true, passwordSignIn)
  handle('revision', false, (value, frame, sender) => {
    if (sender === page) switcher.refresh('revision', value)
  })
  handle('reset', true, () => {
    switcher.clear()
    remote.clear()
    preserveSharedAccount = true
    sso.forget()
    preserveSharedAccount = false
    store.reset()
    safe = false
    pending = null
    status = { online: false }
    applyThemePreference('system')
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
/** Reads the shared accounts and the encrypted session, which can wait for the system keychain. */
function readAccounts() {
  accounts = createSharedAccounts()
  const vault = createVault(path.join(app.getPath('userData'), 'core-session'), electron.safeStorage)
  const coreRequest = createRequest(electron.net)
  qrAuth = createQrAuth({ request: coreRequest, json: jsonRequest(electron.net) })
  sso = ssoManager({
    origin: activeOrigin, settings: read, language, request: coreRequest,
    launch: url => shell.openExternal(url), changed: menus, theme: () => currentTheme(), newer: newerTokens,
    keep(next, spent) { try { accounts.renew(spent, next) } catch {} },
    vault: {
      read: () => {
        const account = accounts.active()
        const shared = sessionFromAccount(account)
        if (shared && (!read().configured || !origin() || shared.workspace === origin())) return shared
        return vault.read()
      },
      save: (value, { renewed = false, ended } = {}) => {
        vault.save(value)
        if (value) {
          // Renewing in the background must not undo an account switch made in another app.
          rememberSession(value, !renewed)
          adoptedShared = true
          return
        }
        if (!preserveSharedAccount) {
          // Two people can use the same workspace, so remove only the account whose session ended.
          dropSharedAccount(ended ? accounts?.find(ended) : accounts?.active())
        }
      }
    },
    done(ok) {
      if (!ok) return ssoMessage('ssoFailed')
      rememberSession(sso.session())
      addingAccount = false
      switcher.clear()
      go()
      poll()
      pullProfileTheme().catch(() => {})
      updateHeader?.()
    }
  })
  syncHeaders(client, origin, language, sso.token)
}
function checkUpdates(manual = false) {
  const say = (message, ...buttons) => dialog.showMessageBox(main, {
    type: 'info', message: t('timed', { message: t(message), time: now() }), buttons: buttons.map(key => t(key)), cancelId: buttons.length - 1
  })
  const tell = message => say(message, 'close').catch(() => {})
  if (safe || !app.isPackaged || (process.platform === 'linux' && !process.env.APPIMAGE)) {
    if (manual) tell('updateUnavailable')
    return
  }
  update ||= updates(require('electron-updater').autoUpdater,
    async (message, action) => (await say(message, action, 'later')).response === 0, tell)
  update(manual)
}
async function ready() {
  app.setAppUserModelId('dev.blasto.bots.desktop')
  store = createStore(path.join(app.getPath('userData'), 'settings.json'))
  const boot = startup(read())
  store.save(boot)
  safe = boot.safe
  setTimeout(() => store.save({ started: null, crashes: 0 }), 30000).unref()
  nativeTheme.themeSource = read().theme_preference
  client = session.fromPartition(partition)
  // Connect while the outline loads and the accounts are read. No request is sent yet.
  if (activeOrigin()) client.preconnect({ url: activeOrigin() })
  switcher = createSwitcher(activeOrigin, client.fetch.bind(client), () => updateHeader?.())
  installDownloads(client, electron, t, now, isWorkspace)
  shareTheme()
  client.cookies.on('changed', (_, cookie, cause, removed) => {
    const value = removed ? null : cookieTheme(cookie, activeOrigin())
    if (!value || value === read().theme_preference) return
    store.save({ theme_preference: value, theme: value })
    applyThemePreference(value, true)
  })
  auth = authManager(language, url => shell.openExternal(url), focus, () => currentTheme())
  nativeTheme.on('updated', () => {
    paintWindows()
    syncTheme()
  })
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
    dialog.showMessageBox(contents === page ? main : BrowserWindow.fromWebContents(contents), {
      message: t('mic', { host: new URL(source).host }), buttons: [t('deny'), t('allow')], cancelId: 0
    }).then(({ response }) => {
      const allowed = response === 1 && source === activeOrigin() && isWorkspace(contents) &&
        contents.mainFrame === frame
      if (allowed) microphone.set(contents, frame)
      else microphone.delete(contents)
      callback(allowed)
    }, () => callback(false))
  })
  client.webRequest.onCompleted(({ url, method, statusCode, responseHeaders }) => {
    if (!trusted(url, activeOrigin())) return
    const path = new URL(url).pathname
    if (statusCode === 401 && path.startsWith('/api/')) return switcher.clear()
    if (statusCode < 200 || statusCode >= 400) return
    if ((method === 'POST' && ['/api/setup', '/api/login'].includes(path)) ||
        ['/api/auth/sso/callback', '/auth/github/callback'].includes(path)) {
      switcher.clear()
      switcher.refresh('auth')
      pullProfileTheme().catch(() => {})
    } else if (path === '/api/entitlements/sync') switcher.refresh('sync')
    else {
      const key = Object.keys(responseHeaders || {}).find(name =>
        ['x-blasto-switcher-revision', 'x-entitlements-revision'].includes(name.toLowerCase()))
      if (key && !['/api/entitlements', '/api/app-switcher'].includes(path)) {
        switcher.refresh('revision', Number(responseHeaders[key][0]))
      }
    }
  })
  // Also cover history traversals, which can bypass will-navigate.
  client.webRequest.onBeforeRequest((details, done) => {
    if (trusted(details.url, activeOrigin()) &&
        ['/api/logout', '/logout', '/api/auth/sso/logout'].includes(new URL(details.url).pathname)) {
      switcher.clear()
      if (details.webContentsId === page?.id) sso.signOut()
    }
    if (details.resourceType === 'webSocket') return done({ cancel: !workspaceRequest(details.url, activeOrigin()) })
    // HTTPS event streams are subresources, never top-level navigations.
    if (details.resourceType !== 'mainFrame') return done({})
    const local = details.url === shellURL && details.webContentsId === page?.id && !!mode
    const allowed = !safe && read().configured && trusted(details.url, origin())
    const core = details.webContentsId === page?.id && !!sso?.allows(details.url)
    // The web client opens this page after its own sign-out, so end the desktop session with it.
    if (core && new URL(details.url).pathname === '/logout') {
      switcher.clear()
      sso.signOut()
    }
    done({ cancel: !local && !allowed && !core })
  })
  main = windowFor(true)
  page.on('will-navigate', (event, url) => {
    if (!trusted(url, activeOrigin()) || new URL(url).pathname !== loginPath) return
    event.preventDefault()
    signIn()
  })
  page.on('did-start-navigation', (event, details, inPlace, top) => {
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
  page.on('did-fail-load', (_, code, description, url, top) => {
    if (top && code !== -3 && !mode && !quitting && (trusted(url, origin()) || sso.allows(url))) showShell('offline')
  })
  page.on('render-process-gone', () => {
    if (quitting) return
    if (safe) return app.exit(1)
    app.relaunch()
    app.exit(1)
  })
  app.on('activate', focus)
  const prepareQuit = () => { quitting = true; auth.cancel(); sso?.cancel() }
  app.on('before-quit', prepareQuit)
  // On macOS the native updater closes windows before app's before-quit.
  if (process.platform === 'darwin') electron.autoUpdater.on('before-quit-for-update', prepareQuit)
  app.on('will-quit', () => store.save({ started: null, crashes: 0 }))
  if (!safe) await showOutline()
  if (quitting) return
  // The outline is not a page to go back to.
  page.once('did-navigate', () => page.navigationHistory.clear())
  readAccounts()
  updateHeader()
  accounts.watch(() => restoreSharedLogin())
  if (!safe) afterLoad(() => {
    // The page refreshes the switcher when it loads, so this only helps when it did not.
    switcher.refresh('focus')
    checkUpdates()
  })
  const initial = pending
  if (initial?.kind === 'settings' || initial?.kind === 'open') pending = null
  if (!safe) restoreSharedLogin()
  if (safe || !read().configured) {
    showShell('welcome')
    if (!safe && (initial?.kind === 'open' || initial?.kind === 'settings')) dispatch(initial)
  } else {
    pending = null
    const link = initial?.origin === activeOrigin() ? null : initial
    // Restoring an account opens the workspace only when the account or its tokens changed.
    if (mode) {
      if (!link || link.origin) go()
      poll()
    }
    // The link comes last, because a restored account may still be connecting.
    if (link) setImmediate(() => dispatch(link))
  }
  electron.powerMonitor.on('resume', () => switcher.refresh('focus'))
  setInterval(poll, 60000).unref()
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  links.register(app, dispatch, focus)
  app.whenReady().then(ready).catch(error => {
    console.error(error)
    app.exit(1)
  })
}
