const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame) installBridge()

function installBridge() {
  const invoke = (name, value) => ipcRenderer.invoke('desktop:' + name, value)
  function subscribe(channel, callback) {
    if (typeof callback !== 'function') throw new TypeError()
    const listener = (_, payload) => callback(payload)
    ipcRenderer.on('desktop:' + channel, listener)
    return () => ipcRenderer.removeListener('desktop:' + channel, listener)
  }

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
      /** @param {{theme: string, language: string}} prefs @returns {Promise<object>} */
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
