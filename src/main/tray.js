const { jumps, languageMenu } = require('./menu')
function trayMenu({ t, go, focus, settings, language, change, quit }, origin, status) {
  const line = label => ({ label, enabled: false })
  return [
    { label: t('open'), click: focus },
    line(origin ? new URL(origin).host : t('welcome')),
    line(t(status.online == null ? 'checking' : status.online ? 'online' : 'offline')),
    ...['active', 'pending'].filter(key => status[key] != null).map(key => line(t(key, { count: status[key] }))),
    { type: 'separator' }, ...jumps(t, go),
    { label: t('settings'), click: settings }, languageMenu(t, language, change),
    { label: t('quit'), click: quit }
  ]
}
function createTray({ Tray, Menu, nativeImage }, file, focus) {
  const icon = nativeImage.createFromPath(file)
  const tray = new Tray(process.platform === 'darwin' ? icon.resize({ width: 16 }) : icon)
  tray.on('click', focus)
  return (...args) => {
    tray.setToolTip(args[0].t('appName'))
    tray.setContextMenu(Menu.buildFromTemplate(trayMenu(...args)))
  }
}
module.exports = { createTray, trayMenu }
