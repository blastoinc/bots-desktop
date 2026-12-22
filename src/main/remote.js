const { trusted } = require('./security')
const { byId } = require('./deep-links')
function remoteManager(create, origin) {
  const windows = new Map()
  function open(id, focusOnly = false, target) {
    const link = byId('remote', id)
    if (!link || (target && !trusted(target, origin()))) return false
    let win = windows.get(id)
    if (!win) {
      if (focusOnly || windows.size >= 12) return false
      win = create()
      windows.set(id, win)
      win.once('closed', () => windows.delete(id))
      win.loadURL(target || origin() + link.path).catch(() => {
        if (!win.isDestroyed()) win.destroy()
      })
    }
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return true
  }
  function clear() {
    for (const win of windows.values()) win.destroy()
    windows.clear()
  }
  return { open, clear }
}
module.exports = { remoteManager }
