const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame) {
  const invoke = (name, value) => ipcRenderer.invoke('desktop:' + name, value)
  contextBridge.exposeInMainWorld('blastoDesktop', {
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
