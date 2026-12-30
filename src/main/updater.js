// electron-updater makes up an ID for each installation and sends it with every request. Everyone sends this one instead.
const ID = { 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' }

/** Returns the check. ask resolves to the person's answer, and tell shows the result of a check that they started. */
function updates(updater, ask, tell) {
  let manual = false
  updater.requestHeaders = ID
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.allowDowngrade = false
  updater.allowPrerelease = false
  const finish = key => {
    if (manual) tell(key)
    manual = false
  }
  const report = error => {
    console.warn('Update failed', error?.code)
    finish('updateFailed')
  }
  updater.on('error', report)
  updater.on('update-not-available', () => finish('updateCurrent'))
  updater.on('update-available', () => {
    manual = false
    ask('update', 'download').then(ok => {
      manual = ok // Someone who asked for the download learns when it fails.
      return ok && updater.downloadUpdate()
    }).catch(report)
  })
  updater.on('update-downloaded', () => {
    manual = false
    ask('ready', 'restart').then(ok => {
      if (ok) updater.quitAndInstall()
    }).catch(report)
  })
  return (interactive = false) => {
    manual ||= interactive // The automatic check must not silence one that the person started.
    updater.checkForUpdates().catch(report)
  }
}
module.exports = { updates }
