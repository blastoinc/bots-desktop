const { preference } = require('../shared/theme')

const themePath = '/api/profile/theme'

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

module.exports = { themePath, readProfileTheme, writeProfileTheme }
