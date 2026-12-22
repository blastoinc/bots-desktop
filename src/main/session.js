const { trusted } = require('./security')
const partition = 'persist:blasto-bots'

function acceptLanguage(language) {
  return language === 'es' ? 'es-ES,es;q=0.9' : 'en-US,en;q=0.9'
}

function workspaceRequest(value, origin) {
  try {
    const url = new URL(value)
    if (['ws:', 'wss:'].includes(url.protocol)) {
      const host = url.host
      url.protocol = 'https:'
      return host === new URL(origin).host && trusted(url, origin)
    }
    return trusted(value, origin)
  } catch { return false }
}

function syncHeaders(client, origin, language) {
  client.webRequest.onBeforeSendHeaders((details, done) => {
    const headers = details.requestHeaders
    if (workspaceRequest(details.url, origin())) {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'accept-language') delete headers[key]
      }
      headers['Accept-Language'] = acceptLanguage(language())
    }
    done({ requestHeaders: headers })
  })
}

function themePayload(theme) {
  return { source: theme.themeSource, dark: theme.shouldUseDarkColors }
}

module.exports = { partition, acceptLanguage, workspaceRequest, syncHeaders, themePayload }
