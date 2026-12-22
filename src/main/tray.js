const { jumps, languageMenu } = require('./menu')
function trayMenu({ t, go, focus, settings, language, change, quit }, origin, status) {
  const line = label => ({ label, enabled: false })
  return [
    { label: t('open'), click: focus },
    line(new URL(origin).host),
    line(t(status.online == null ? 'checking' : status.online ? 'online' : 'offline')),
    ...['active', 'pending'].map(key => line(t(key, { count: status[key] ?? '—' }))),
    { type: 'separator' }, ...jumps(t, go),
    { label: t('settings'), click: settings }, languageMenu(t, language, change),
    { label: t('quit'), click: quit }
  ]
}
function createTray({ Tray, Menu, nativeImage }, file, focus) {
  const icon = nativeImage.createFromPath(file)
  const tray = new Tray(process.platform === 'darwin' ? icon.resize({ width: 16 }) : icon)
  tray.setToolTip('Blasto Bots Desktop')
  tray.on('click', focus)
  return (...args) => tray.setContextMenu(Menu.buildFromTemplate(trayMenu(...args)))
}
module.exports = { createTray, trayMenu }
