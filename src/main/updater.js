function updates(updater, ask) {
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.allowDowngrade = false
  updater.allowPrerelease = false
  const report = error => console.warn('Update failed', error?.code)
  updater.on('error', report)
  updater.on('update-available', () => {
    ask('update', 'download').then(ok => ok && updater.downloadUpdate()).catch(report)
  })
  updater.on('update-downloaded', () => {
    ask('ready', 'restart').then(ok => {
      if (ok) updater.quitAndInstall()
    }).catch(report)
  })
  updater.checkForUpdates().catch(report)
}
module.exports = { updates }
