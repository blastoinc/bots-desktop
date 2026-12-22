const paths = { bot: 'bots', room: 'rooms', approval: 'approvals', remote: 'remote' }
function parse(value) {
  if (typeof value !== 'string') return null
  if (/^blasto-bots:\/\/settings\/?$/i.test(value)) return { kind: 'settings' }
  const match = /^blasto-bots:\/\/(bot|room|approval|remote)\/([a-z0-9_-]{1,128})$/i.exec(value)
  if (!match) return null
  const kind = match[1].toLowerCase()
  return { kind, id: match[2], path: '/' + paths[kind] + '/' + match[2] }
}
function byId(kind, id) {
  return typeof id === 'string' ? parse('blasto-bots://' + kind + '/' + id) : null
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
