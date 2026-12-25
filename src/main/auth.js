const http = require('node:http')
const { randomBytes } = require('node:crypto')
const { translate } = require('../shared/i18n')
const { palettes } = require('../shared/theme')
const callback = 'blasto-bots://auth/callback'
const timeoutMs = 180000

function parseAuthCallback(value, base = callback) {
  if (typeof value !== 'string' || value.length > 8192 || !value.startsWith(base + '?') ||
      /[#\s\x00-\x1f]/.test(value)) return null
  const fields = {}
  for (const [key, data] of new URLSearchParams(value.slice(base.length + 1))) {
    if (!['token', 'state', 'code'].includes(key) || Object.hasOwn(fields, key) ||
        !/^[!-~]{1,4096}$/.test(data)) return null
    fields[key] = data
  }
  if (!!fields.token === !!fields.code || (fields.code && !fields.state)) return null
  return fields
}

function completionPage(lang, message, theme = {}) {
  const dark = theme.resolved === 'dark' || (theme.theme_preference !== 'light' && theme.dark)
  const { bg, ink } = palettes[dark ? 'dark' : 'light']
  const font = dark ? 'Geist,Inter,system-ui,sans-serif' : "'Source Serif 4',ui-serif,'Noto Serif',Georgia,serif"
  return '<!doctype html><html lang="' + lang + '" data-theme="' + (dark ? 'dark' : 'light') + '"><head><meta charset="utf-8"><title>' +
    message + '</title><style>:root{color-scheme:' + (dark ? 'dark' : 'light') + '}body{margin:0;min-height:100vh;display:grid;place-items:center;background:' +
    bg + ';color:' + ink + ';font:500 22px/1.4 ' + font + '}p{margin:0;padding:24px;max-width:480px;text-align:center}</style></head><body><main><p>' +
    message + '</p></main></body></html>'
}

function startLoopbackAuth({ state, language, complete, timeout = timeoutMs, theme = () => ({}) }) {
  return new Promise((resolve, reject) => {
    let redirectUri, timer, closed = false
    function close() {
      closed = true
      clearTimeout(timer)
      server.close()
      server.closeAllConnections()
    }
    const server = http.createServer((req, res) => {
      const data = req.headers.host === new URL(redirectUri).host
        ? parseAuthCallback('http://' + req.headers.host + req.url, redirectUri)
        : null
      const valid = !closed && req.method === 'GET' && data?.state === state && !!state && complete(data)
      const lang = language()
      const message = translate(lang, valid ? 'authDone' : 'authInvalid')
      res.writeHead(valid ? 200 : 400, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer', Connection: 'close'
      })
      if (valid) res.once('finish', () => server.closeAllConnections())
      res.end(completionPage(lang, message, theme()))
      if (valid) {
        closed = true
        clearTimeout(timer)
        server.close()
      }
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      redirectUri = 'http://127.0.0.1:' + server.address().port + '/auth/callback'
      timer = setTimeout(close, timeout)
      timer.unref()
      resolve({ redirectUri, close })
    })
  })
}

// Bind each single-use response to the document that initiated sign-in.
function authManager(language, launch, focus, theme = () => ({})) {
  let active
  function cancel() {
    active?.close()
    active = null
  }
  async function start(frame, method = 'loopback') {
    if (!['loopback', 'protocol'].includes(method) || active) return false
    const source = frame.url
    const state = randomBytes(32).toString('hex')
    const flow = { method, close: () => {} }
    active = flow
    let timer
    flow.complete = data => {
      if (active !== flow || (data.state !== state && !(method === 'protocol' && data.token && !data.state))) return false
      try {
        if (frame.detached || frame.top !== frame || new URL(frame.url).origin !== new URL(source).origin) return false
        frame.send('desktop:auth', data)
      } catch { return false }
      clearTimeout(timer)
      active = null
      focus()
      return true
    }
    try {
      const listener = method === 'loopback'
        ? await startLoopbackAuth({ state, language, complete: flow.complete, theme })
        : { redirectUri: callback, close() {} }
      if (active !== flow) { listener.close(); return false }
      timer = setTimeout(cancel, timeoutMs)
      timer.unref()
      flow.close = () => { clearTimeout(timer); listener.close() }
      const url = new URL('/auth/github', source)
      url.searchParams.set('redirect_uri', listener.redirectUri)
      url.searchParams.set('state', state)
      await launch(url.href)
      return true
    } catch {
      if (active === flow) cancel()
      return false
    }
  }
  return { start, cancel, receive: data => active?.method === 'protocol' && active.complete(data) }
}

module.exports = { callback, timeoutMs, parseAuthCallback, startLoopbackAuth, authManager }
