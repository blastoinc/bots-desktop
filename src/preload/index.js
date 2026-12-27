const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame) installBridge()

function themeFromArgv() {
  const argv = process.argv || []
  const flag = [...argv].reverse().find(value => typeof value === 'string' && value.startsWith('--blasto-theme='))
  const value = flag && flag.slice('--blasto-theme='.length)
  return ['system', 'light', 'dark'].includes(value) ? value : 'system'
}

function applyTheme(detail) {
  if (typeof document === 'undefined' || !document.documentElement) return
  const preference = ['system', 'light', 'dark'].includes(detail?.theme_preference || detail?.source)
    ? (detail.theme_preference || detail.source) : themeFromArgv()
  document.documentElement.setAttribute('data-theme', preference)
  document.documentElement.setAttribute('data-module', 'bots')
}

function paintFind(dialog) {
  if (!dialog?.style) return
  const dark = document.documentElement?.dataset.theme === 'dark' ||
    (document.documentElement?.dataset.theme !== 'light' &&
      typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches)
  // A sandboxed preload cannot load src/shared/theme.js, so these repeat its palettes.
  const ink = dark ? '#efece6' : '#141413'
  const surface = dark ? '#262624' : '#ffffff'
  const line = dark ? 'rgba(239,236,230,.15)' : 'rgba(20,20,19,.16)'
  const shadow = dark ? '0 12px 40px rgba(0,0,0,.35)' : '0 8px 32px rgba(20,20,19,.12)'
  dialog.style.cssText = `padding:8px;border:1px solid ${line};border-radius:14px;background:${surface};color:${ink};box-shadow:${shadow};font:14px/1.5 Geist,Inter,system-ui,sans-serif`
  for (const node of dialog.querySelectorAll('input,button')) {
    const border = node.tagName === 'INPUT' ? `1px solid ${line}` : '0'
    node.style.cssText = `min-height:36px;margin:2px;padding:0 12px;border:${border};border-radius:10px;background:transparent;color:${ink};font:inherit`
  }
}

function installBridge() {
  const invoke = (name, value) => ipcRenderer.invoke('desktop:' + name, value)
  function subscribe(channel, callback) {
    if (typeof callback !== 'function') throw new TypeError()
    const listener = (_, payload) => callback(payload)
    ipcRenderer.on('desktop:' + channel, listener)
    return () => ipcRenderer.removeListener('desktop:' + channel, listener)
  }

  applyTheme({ theme_preference: themeFromArgv() })
  subscribe('theme', applyTheme)

  if (location.protocol === 'file:' && location.pathname.endsWith('/switcher.html')) {
    contextBridge.exposeInMainWorld('appSwitcher', {
      subscribe: callback => subscribe('switcher', callback),
      jump: callback => subscribe('jump', callback),
      expand: value => invoke('switch', value === true),
      launch: (id, browser) => invoke('switch', { id, browser })
    })
    contextBridge.exposeInMainWorld('accountSwitcher', {
      subscribe: callback => subscribe('accounts', callback),
      expand: value => invoke('account', { expand: value === true }),
      activate: id => invoke('account', { activate: id }),
      add: () => invoke('account', { add: true }),
      signOut: () => invoke('account', { signOut: true }),
      signOutAll: () => invoke('account', { signOutAll: true }),
      linkQr: () => invoke('account', { linkQr: true }),
      linkQrStatus: () => invoke('account', { linkQrStatus: true }),
      linkQrCancel: () => invoke('account', { linkQrCancel: true })
    })
    return
  }
  if (typeof window !== 'undefined' && ['https:', 'http:'].includes(location.protocol)) {
    window.addEventListener('blasto:entitlements-change', event => {
      const revision = event.detail?.revision
      if (Number.isSafeInteger(revision)) invoke('revision', revision)
    })
  }

  let search
  subscribe('find', labels => {
    if (search?.open) return search.querySelector('input').select()
    search = document.createElement('dialog')
    const input = document.createElement('input')
    input.placeholder = labels.find
    input.setAttribute('aria-label', labels.find)
    const next = document.createElement('button')
    next.textContent = labels.next
    const close = document.createElement('button')
    close.textContent = labels.close
    close.onclick = () => search.close()
    search.onclose = () => {
      invoke('search', '')
      search.remove()
    }
    next.onclick = () => invoke('search', input.value)
    input.onkeydown = event => {
      if (event.key === 'Enter') next.click()
    }
    search.append(input, next, close)
    paintFind(search)
    document.body.append(search)
    search.showModal()
    input.focus()
  })
  subscribe('locale', language => {
    if (search?.open) search.close()
    // Leave the lang of the page alone. The workspace reads it as state, and an account can have its own language.
    window.dispatchEvent(new CustomEvent('blasto:locale-change', { detail: { language } }))
  })
  subscribe('theme', detail => window.dispatchEvent(new CustomEvent('blasto:theme-change', { detail })))
  contextBridge.exposeInMainWorld('blastoDesktop', {
    platform: 'desktop',
    ...(location.protocol === 'https:' ? {
      openHelpDocs: () => invoke('helpDocs'),
      openHelpAssistant: () => invoke('helpAssistant')
    } : {}),
    onLocaleChanged: callback => subscribe('locale', callback),
    onThemeChanged: callback => subscribe('theme', callback),
    startOAuthFlow: method => invoke('oauth', method),
    onAuthCallback: callback => subscribe('auth', callback),
    /** @param {string} id @returns {Promise<boolean>} */
    notifyApproval: id => invoke('approval', id),
    /** @param {string} sessionId @returns {Promise<boolean>} */
    popOut: sessionId => invoke('remote', sessionId),
    /** @param {string} sessionId @returns {Promise<boolean>} */
    focusRemote: sessionId => invoke('focus', sessionId),
    ...(location.protocol === 'file:' ? {
      /** @returns {Promise<object>} Local settings and localized strings. */
      settings: () => invoke('settings'),
      /** @param {{theme_preference?: string, theme?: string, language: string}} prefs @returns {Promise<object>} */
      preferences: prefs => invoke('preferences', prefs),
      /** @param {string} origin @returns {Promise<object>} */
      check: origin => invoke('check', origin),
      /** @param {string} origin @returns {Promise<boolean>} */
      connect: origin => invoke('connect', origin),
      /** @param {string} origin @returns {Promise<object>} */
      signIn: origin => invoke('signIn', origin),
      /** @param {string} origin @returns {Promise<object>} */
      qrStart: origin => invoke('qrStart', origin),
      /** @returns {Promise<object>} */
      qrStatus: () => invoke('qrStatus'),
      /** @returns {Promise<boolean>} */
      qrCancel: () => invoke('qrCancel'),
      /** @param {{url: string, username: string, password: string}} value @returns {Promise<object>} */
      passwordSignIn: value => invoke('passwordSignIn', value),
      /** @returns {Promise<void>} */
      reset: () => invoke('reset')
    } : {})
  })
}
