const { preferences, shellURL } = require('./security')
const { installed } = require('./switcher')

function mountHeader(electron, win, page, switcher, state) {
  const { WebContentsView, ipcMain, app, shell } = electron
  const url = new URL('switcher.html', shellURL).href
  const view = new WebContentsView({ webPreferences: preferences('switcher', state().theme) })
  const header = view.webContents
  view.setBackgroundColor('#00000000')
  win.contentView.addChildView(view)
  let expanded = false
  function layout() {
    const [width, height] = win.getContentSize()
    page.setBounds({ x: 0, y: 48, width, height: Math.max(0, height - 48) })
    view.setBounds({ x: 0, y: 0, width, height: expanded ? height : 48 })
  }
  function rows(active = state().active) {
    return active ? switcher.rows() : []
  }
  function update() {
    if (header.isDestroyed() || header.getURL() !== url) return
    const { language, strings, active, accounts } = state()
    const apps = rows(active).map(({ id, name }) => ({ id, name }))
    if (apps.length <= 1 && !expanded) layout()
    header.send('desktop:switcher', { apps, language, strings, mac: process.platform === 'darwin' })
    header.send('desktop:accounts', { ...(accounts || { accounts: [], activeAccountId: null }), language, strings, signedIn: !!active })
  }
  function fromHeader(event) {
    return event.sender === header && event.senderFrame && event.senderFrame === header.mainFrame &&
      event.senderFrame.url === url
  }
  ipcMain.handle('desktop:switch', (event, data) => {
    if (!fromHeader(event)) return false
    if (typeof data === 'boolean') {
      expanded = data && rows().length > 1
      layout()
      if (expanded) header.focus()
      return expanded
    }
    if (rows().length <= 1 || typeof data?.id !== 'string') return false
    return switcher.launch(data.id, scheme => installed(app, scheme), target => shell.openExternal(target), data.browser === true)
  })
  ipcMain.handle('desktop:account', async (event, data) => {
    if (!fromHeader(event) || !data || typeof data !== 'object') return false
    if (typeof data.expand === 'boolean') {
      expanded = data.expand
      layout()
      if (expanded) header.focus()
      return expanded
    }
    const accounts = state().accountActions
    if (!accounts) return false
    if (typeof data.activate === 'string') return accounts.activate(data.activate)
    if (data.add === true) return accounts.add()
    if (data.signOut === true) return accounts.signOut()
    if (data.signOutAll === true) return accounts.signOutAll()
    if (data.linkQr === true) return accounts.linkQr()
    if (data.linkQrStatus === true) return accounts.linkQrStatus()
    if (data.linkQrCancel === true) return accounts.linkQrCancel()
    return false
  })
  function shortcut(event, input) {
    if (input.type !== 'keyDown' || input.key.toLowerCase() !== 'k' || !(input.control || input.meta) ||
        input.alt || input.shift || rows().length <= 1) return
    event.preventDefault()
    header.send('desktop:jump')
  }
  page.webContents.on('before-input-event', shortcut)
  header.on('before-input-event', shortcut)
  header.setWindowOpenHandler(() => ({ action: 'deny' }))
  header.on('will-navigate', event => event.preventDefault())
  header.on('did-finish-load', () => {
    expanded = false
    layout()
    update()
  })
  win.on('resize', layout)
  win.once('closed', () => {
    header.close()
    page.webContents.close()
  })
  layout()
  header.loadURL(url)
  return update
}
module.exports = { mountHeader }
