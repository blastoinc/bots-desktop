const http = require('node:http')
const { randomBytes } = require('node:crypto')
const { translate } = require('../shared/i18n')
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
  const surface = dark ? '#1E1D24' : '#FFFFFF'
  const ink = dark ? '#F6F5FA' : '#161529'
  const muted = dark ? '#A4A1B5' : '#5B587A'
  const line = dark ? '#302E3D' : '#E3E0F2'
  const canvas = dark
    ? 'radial-gradient(circle at 18% 12%, rgba(255, 120, 90, 0.12), transparent 34%), #141318'
    : 'linear-gradient(135deg, rgba(249, 115, 82, 0.08) 0%, rgba(139, 92, 246, 0.09) 48%, rgba(56, 189, 248, 0.10) 100%), #F8F7FC'
  return '<!doctype html><html lang="' + lang + '" data-theme="' + (dark ? 'dark' : 'light') + '"><head><meta charset="utf-8"><title>' +
    message + '</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:' + canvas +
    ';color:' + ink + ';font:15px/1.5 Geist,Inter,system-ui,sans-serif}main{width:min(100% - 32px,420px);padding:28px;background:' +
    surface + ';border:1px solid ' + line + ';border-radius:20px}p{margin:0;color:' + muted + '}</style></head><body><main><p>' +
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
