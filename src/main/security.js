const path = require('node:path')
const { pathToFileURL } = require('node:url')
const shellURL = pathToFileURL(path.join(__dirname, '../renderer/shell.html')).href

function workspace(value) {
  if (typeof value !== 'string' || !/^https:\/\/[^/?#\\\s]+\/?$/i.test(value) || value.includes('@')) return null
  try { return new URL(value).origin } catch { return null }
}

function loopback(value) {
  return typeof value === 'string' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(value)
}

function local(value) {
  return loopback(value)
}

function switchLocal(value) {
  return loopback(value) && process.env.BLASTO_LOCAL_MODE === 'true'
}

function switchOrigin(value) {
  if (typeof value !== 'string' || (!switchLocal(value) &&
      !/^https:\/\/(?:[a-zA-Z0-9.-]+|\[[\da-fA-F:.]+\])(?::\d+)?\/?$/.test(value))) return null
  try {
    const url = new URL(value)
    const host = url.hostname
    if (host.length > 253 || host === 'example' || url.port === '0' || /^(?:0\.0\.0\.0|\[::\])$/.test(host) ||
        /(^|\.)(?:placeholder|changeme|replace-me|your-?domain|example\.(?:com|org|net)|invalid)(\.|$)/i.test(host) ||
        (!host.startsWith('[') && host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) return null
    return url.origin
  } catch { return null }
}

function workspaceOrigin(value) {
  return workspace(value) || (loopback(value) ? new URL(value).origin : null)
}

/** Accepts a self-hosted Blasto URL, including a bare hostname that becomes HTTPS. */
function normalizeBlastoUrl(value) {
  if (typeof value !== 'string') return null
  let text = value.trim()
  if (!text || text.length > 2048 || /[\s\\]/.test(text)) return null
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(text)) {
    if (text.startsWith('//') || text.includes('@')) return null
    if (!text.includes('.') && !/^localhost(?::\d+)?$/i.test(text)) return null
    text = 'https://' + text
  }
  return workspaceOrigin(text)
}

function trusted(value, origin) {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || local(url.origin)) && !url.username && !url.password && url.origin === origin
  } catch { return false }
}

/** The only Core pages that a workspace window may show: sign-in and sign-out. */
function coreRoute(value, core) {
  if (!workspace(core) || !trusted(value, core)) return false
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

function preferences(partition, themePreference) {
  const { argument } = require('../shared/theme')
  return {
    partition, preload: path.join(__dirname, '../preload/index.js'),
    additionalArguments: [argument(themePreference)],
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
module.exports = { switchOrigin, workspaceOrigin, workspace, trusted, coreRoute, external, preferences, guard, shellURL, normalizeBlastoUrl, loopback }
