const path = require('node:path')

function sanitizeFilename(value, fallback = 'download') {
  let name = String(value || '').split(/[\\/]/).pop()
    .replace(/[<>:"|?*\x00-\x1f\x7f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim().replace(/^\.+/, '')
  name = name.replace(/[. ]+$/, '')
  const extension = name.match(/\.tar\.(?:gz|bz2|xz)$/i)?.[0] ?? path.extname(name)
  if (Array.from(name).length > 60) {
    const suffix = extension.length <= 16 ? extension : ''
    name = Array.from(name).slice(0, 60 - suffix.length).join('').replace(/[. ]+$/, '') + suffix
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(\.|$)/i.test(name)) name = '_' + name
  return name || fallback
}

function installDownloads(client, { app, Notification, shell }, t, now, allowed) {
  client.on('will-download', (event, item, contents) => {
    if (!allowed(contents)) return event.preventDefault()
    const name = sanitizeFilename(item.getFilename(), t('fileName'))
    item.setSaveDialogOptions({
      title: t('save'), defaultPath: path.join(app.getPath('downloads'), name)
    })
    let last, previous = 0
    function notify(key, progress = '', file) {
      if (!Notification.isSupported()) return
      last?.close()
      last = new Notification({
        title: t(key), body: t('fileStatus', { name, progress, time: now() }), silent: !file
      })
      if (file) last.once('click', () => shell.showItemInFolder(file))
      last.show()
    }
    item.on('updated', (_, state) => {
      if (state !== 'progressing' || Date.now() - previous < 15000) return
      previous = Date.now()
      const size = item.getTotalBytes()
      notify('downloading', size > 0 ? Math.floor(100 * item.getReceivedBytes() / size) + '%' : '')
    })
    item.once('done', (_, state) => {
      if (state === 'completed') notify('downloaded', '', item.getSavePath())
      else if (state === 'cancelled') last?.close()
      else notify('interrupted')
    })
  })
}
module.exports = { sanitizeFilename, installDownloads }
