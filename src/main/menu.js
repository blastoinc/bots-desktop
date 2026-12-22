function languageMenu(t, preference, change) {
  return {
    label: t('language'),
    submenu: ['auto', 'en', 'es'].map(value => ({
      label: t(value), type: 'radio', checked: value === preference, click: () => change(value)
    }))
  }
}
function jumps(t, go) {
  return ['bots', 'rooms', 'approvals'].map((name, i) => ({
    label: t(name), accelerator: 'CmdOrCtrl+' + (i + 1), click: () => go('/' + name)
  }))
}
function install(Menu, { t, go, settings, language, change, quit }) {
  const role = name => ({ label: t(name), role: name })
  const group = (name, roles) => ({ label: t(name), submenu: roles.map(role) })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Blasto Bots Desktop', submenu: [
      role('about'), { label: t('settings'), accelerator: 'CmdOrCtrl+,', click: settings },
      languageMenu(t, language, change),
      ...(process.platform === 'darwin' ? [role('hide')] : []),
      { label: t('quit'), accelerator: 'CmdOrCtrl+Q', click: quit }
    ] },
    group('edit', ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']),
    { label: t('view'), submenu: [
      ...jumps(t, go), { type: 'separator' },
      ...['reload', 'zoomIn', 'zoomOut', 'resetZoom', 'togglefullscreen'].map(role)
    ] },
    group('window', ['minimize', 'close'])
  ]))
}
module.exports = { install, jumps, languageMenu }
