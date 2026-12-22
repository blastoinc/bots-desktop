const { trusted } = require('./security')

const docs = '#help/docs'
const assistant = '#help/assistant'

function navigationURL(origin, current, route) {
  if (route !== docs && route !== assistant) return origin + route
  const url = new URL(trusted(current, origin) ? current : origin)
  url.hash = route
  return url.href
}

module.exports = { docs, assistant, navigationURL }
