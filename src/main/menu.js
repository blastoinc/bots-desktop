const help = require('./help')

function languageMenu(t, preference, change) {
  return {
    label: t('language'),
    submenu: ['auto', 'en', 'es'].map(value => ({
      label: t(value), type: 'radio', checked: value === preference, click: () => change(value)
    }))
  }
}
function jumps(t, go) {
  return ['bots', 'rooms', 'approvals', 'remote', 'connectors', 'webSettings', 'home'].map((name, i) => ({
    label: t(name), accelerator: 'CmdOrCtrl+' + (i + 1), click: () => go(name === 'home' ? '/' : name === 'webSettings' ? '/settings' : '/' + name)
  }))
}
function install(Menu, { t, go, settings, language, change, quit, navigate, sso }) {
  const role = name => ({ label: t(name), role: name })
  const group = (name, roles) => ({ label: t(name), submenu: roles.map(role) })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: t('appName'), submenu: [
      role('about'), { label: t('settings'), accelerator: 'CmdOrCtrl+,', click: settings },
      languageMenu(t, language, change),
      ...(sso ? [
        { label: t('ssoSignIn'), click: () => sso.signIn() },
        { label: t('ssoSignOut'), click: () => sso.signOut() }
      ] : []),
      ...(process.platform === 'darwin' ? [role('hide')] : []),
      { label: t('quit'), accelerator: 'CmdOrCtrl+Q', click: quit }
    ] },
    group('edit', ['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll']),
    { label: t('view'), submenu: [
      ...jumps(t, go), { type: 'separator' },
      ...['back', 'forward', 'find'].map((key, i) => ({
        label: t(key), accelerator: 'CmdOrCtrl+' + ['[', ']', 'F'][i], click: () => navigate(key)
      })),
      ...['reload', 'forceReload', 'zoomIn', 'zoomOut', 'resetZoom', 'togglefullscreen'].map(role)
    ] },
    group('window', ['minimize', 'close']),
    { label: t('help'), role: 'help', submenu: [
      { label: t('documentation'), accelerator: 'F1', click: () => go(help.docs) },
      { label: t('helpAssistant'), accelerator: 'CmdOrCtrl+Shift+H', click: () => go(help.assistant) }
    ] }
  ]))
}
module.exports = { install, jumps, languageMenu, contextMenu }

function contextMenu(contents, params, t, clipboard) {
  const items = []
  if (params.isEditable) {
    for (const word of params.dictionarySuggestions || []) {
      items.push({ label: word, click: () => contents.replaceMisspelling(word) })
    }
    if (items.length) items.push({ type: 'separator' })
  }
  for (const role of ['cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll']) {
    const flag = role === 'pasteAndMatchStyle' ? 'canPaste' : 'can' + role[0].toUpperCase() + role.slice(1)
    items.push({ label: t(role), role, enabled: !!params.editFlags[flag] })
  }
  if (params.linkURL) items.push({ label: t('copyLink'), click: () => clipboard.writeText(params.linkURL) })
  return items
}
