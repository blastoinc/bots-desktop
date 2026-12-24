const { trusted } = require('./security')
const { payload } = require('../shared/theme')
const partition = 'persist:blasto-bots'

function acceptLanguage(language) {
  return language === 'es' ? 'es-ES,es;q=0.9' : 'en-US,en;q=0.9'
}

function workspaceRequest(value, origin) {
  try {
    const url = new URL(value)
    if (['ws:', 'wss:'].includes(url.protocol)) {
      const host = url.host
      url.protocol = new URL(origin).protocol
      return host === new URL(origin).host && trusted(url, origin)
    }
    return trusted(value, origin)
  } catch { return false }
}

// Pages of other sites embedded in the workspace must not act with the Core token.
function workspaceFrame({ resourceType, frame }, origin) {
  if (resourceType === 'mainFrame' || !frame) return true
  try { return frame.origin === origin } catch { return false }
}

function syncHeaders(client, origin, language, token = () => null) {
  let sent
  client.webRequest.onBeforeSendHeaders((details, done) => {
    const headers = details.requestHeaders
    const authorization = Object.keys(headers).find(key => key.toLowerCase() === 'authorization')
    if (!workspaceRequest(details.url, origin())) {
      // A redirect must not carry the Core token to another origin.
      if (sent && headers[authorization] === sent) delete headers[authorization]
      return done({ requestHeaders: headers })
    }
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'accept-language') delete headers[key]
    }
    headers['Accept-Language'] = acceptLanguage(language())
    function finish(value) {
      if (value) headers.Authorization = sent = 'Bearer ' + value
      done({ requestHeaders: headers })
    }
    const value = authorization || !workspaceFrame(details, origin()) ? null : token()
    if (value instanceof Promise) value.then(finish, () => finish(null))
    else finish(value)
  })
}

function themePayload(theme, themePreference) {
  return payload(theme, themePreference)
}

module.exports = { partition, acceptLanguage, workspaceRequest, syncHeaders, themePayload }
