const { preference } = require('../shared/theme')

const themePath = '/api/profile/theme'
const cookieName = 'blasto_theme_preference'

/** The cookie that the web client reads before its first paint, with the attributes that the web client gives it. */
function themeCookie(origin, value) {
  const { hostname, protocol } = new URL(origin)
  const shared = hostname === 'blasto.dev' || hostname.endsWith('.blasto.dev')
  return {
    url: origin, name: cookieName, value, path: '/', sameSite: 'lax', secure: protocol === 'https:',
    ...(shared ? { domain: '.blasto.dev' } : {}), expirationDate: Math.floor(Date.now() / 1000) + 31536000
  }
}

/** The choice in a cookie that belongs to this workspace, or null. */
function cookieTheme(cookie, origin) {
  if (!origin || cookie.name !== cookieName) return null
  const host = new URL(origin).hostname
  const domain = (cookie.domain || '').replace(/^\./, '')
  return host === domain || (!cookie.hostOnly && host.endsWith('.' + domain)) ? preference(cookie.value) : null
}

function stored(data) {
  const value = preference(data?.theme_preference ?? data?.data?.theme_preference)
  return value ? { theme_preference: value, synced: data?.synced === true } : null
}

async function requestTheme(origin, request, method, theme_preference) {
  if (!origin) return null
  try {
    const response = await request(origin + themePath, {
      method, redirect: 'error', credentials: 'include', cache: 'no-store',
      signal: AbortSignal.timeout(5000),
      ...(method === 'PUT' ? {
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ theme_preference })
      } : { headers: { Accept: 'application/json' } })
    })
    if (!response.ok) return null
    return stored(await response.json())
  } catch { return null }
}

function readProfileTheme(origin, request) {
  return requestTheme(origin, request, 'GET')
}

function writeProfileTheme(origin, request, theme_preference) {
  return preference(theme_preference) ? requestTheme(origin, request, 'PUT', theme_preference) : Promise.resolve(null)
}

module.exports = { themePath, themeCookie, cookieTheme, readProfileTheme, writeProfileTheme }
