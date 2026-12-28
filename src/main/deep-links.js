const { switchOrigin } = require('./security')
const { parseAuthCallback } = require('./auth')
const help = require('./help')
function parse(value) {
  if (typeof value !== 'string') return null
  if (/^blasto-bots:\/\/open\/?\?[^#]*$/i.test(value)) {
    const origins = new URL(value).searchParams.getAll('origin')
    const origin = origins.length === 1 && switchOrigin(origins[0])
    return origin ? { kind: 'open', origin } : null
  }
  const auth = parseAuthCallback(value)
  if (auth) return { kind: 'auth', data: auth }
  const topic = /^blasto-bots:\/\/help\/(docs|assistant)\/?$/i.exec(value)
  if (topic) return { kind: 'view', path: help[topic[1].toLowerCase()] }
  // The web workspace is one page, so links for a bot, room, approval or session open it too.
  if (/^blasto-bots:\/\/(home|bots)\/?$/i.test(value)) return { kind: 'view', path: '/' }
  if (/^blasto-bots:\/\/settings\/?$/i.test(value)) return { kind: 'settings' }
  const match = /^blasto-bots:\/\/(bot|room|approval|remote)\/([a-z0-9_-]{1,128})$/i.exec(value)
  if (!match) return null
  return { kind: match[1].toLowerCase(), id: match[2], path: '/' }
}
function byId(kind, id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? parse('blasto-bots://' + kind + '/' + id) : null
}
function register(app, dispatch, focus) {
  const fromArgs = args => args.map(parse).find(Boolean)
  app.on('open-url', (event, url) => {
    event.preventDefault()
    const link = parse(url)
    if (link) dispatch(link)
  })
  app.on('second-instance', (_, args) => {
    const link = fromArgs(args)
    if (link) dispatch(link)
    else focus()
  })
  const initial = fromArgs(process.argv)
  if (initial) dispatch(initial)
  if (app.isPackaged) app.setAsDefaultProtocolClient('blasto-bots')
}
module.exports = { parse, byId, register }
