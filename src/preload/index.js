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
  const ink = dark ? '#F6F5FA' : '#161529'
  const surface = dark ? '#262530' : '#FFFFFF'
  const line = dark ? '#3F3C50' : '#CDC8E8'
  const muted = dark ? '#A4A1B5' : '#5B587A'
  dialog.style.cssText = `padding:16px;border:1px solid ${line};border-radius:20px;background:${surface};color:${ink};box-shadow:0 8px 20px rgba(76,58,158,.10),0 28px 64px rgba(76,58,158,.16);font:14px/1.5 Geist,Inter,system-ui,sans-serif`
  for (const node of dialog.querySelectorAll('input,button')) {
    node.style.cssText = `min-height:40px;margin:4px;padding:8px 12px;border:1px solid ${line};border-radius:${node.tagName === 'INPUT' ? '10px' : '11px'};background:${surface};color:${node.tagName === 'INPUT' ? ink : muted};font:inherit`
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
    document.documentElement.lang = language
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
      /** @returns {Promise<void>} */
      reset: () => invoke('reset')
    } : {})
  })
}
