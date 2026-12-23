const path = require('node:path')
const { pathToFileURL } = require('node:url')
const shellURL = pathToFileURL(path.join(__dirname, '../renderer/shell.html')).href

function workspace(value) {
  if (typeof value !== 'string' || !/^https:\/\/[^/?#\\\s]+\/?$/i.test(value) || value.includes('@')) return null
  try { return new URL(value).origin } catch { return null }
}

function trusted(value, origin) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && url.origin === origin
  } catch { return false }
}

/** The only Core pages that a workspace window may show: sign-in and sign-out. */
function coreRoute(value, core) {
  if (!core || !trusted(value, core)) return false
  const { pathname } = new URL(value)
  return ['/authorize', '/logout'].includes(pathname) || pathname.startsWith('/api/auth/sso/')
}

function external(value) {
  try {
    const url = new URL(value)
    if (!url.username && !url.password && ['https:', 'mailto:'].includes(url.protocol)) return url.href
  } catch {}
  return null
}

function preferences(partition) {
  return {
    partition, preload: path.join(__dirname, '../preload/index.js'),
    contextIsolation: true, nodeIntegration: false, sandbox: true,
    webSecurity: true, spellcheck: true, webviewTag: false,
    // The page still receives drop events. Files dropped elsewhere are ignored.
    navigateOnDragDrop: false
  }
}

function guard(contents, origin, local, open, route, popOut = () => false, sso = () => false) {
  const allowed = url => (local && url === shellURL) || trusted(url, origin()) || sso(url)
  function redirect(url) {
    if (url.startsWith('blasto-bots:')) return route(url)
    const target = external(url)
    if (target) open(target).catch(() => {})
  }
  contents.on('will-navigate', (event, url) => {
    if (allowed(url)) return
    event.preventDefault()
    redirect(url)
  })
  contents.on('will-redirect', (event, url, inPlace, main) => {
    if (main !== false && !allowed(url)) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    if (trusted(url, origin())) {
      if (!popOut(url)) contents.loadURL(url).catch(() => {})
    }
    else redirect(url)
    return { action: 'deny' }
  })
}
module.exports = { workspace, trusted, coreRoute, external, preferences, guard, shellURL }
