const api = window.blastoDesktop
const $ = selector => document.querySelector(selector)
const statusLine = $('[role=status]')
let strings
let revision = 0

function render(data) {
  strings = data.strings
  document.documentElement.lang = data.language
  document.querySelectorAll('[data-text]').forEach(node => {
    node.textContent = strings[node.dataset.text]
  })
  $('aside').hidden = !data.safe
  $('h1').textContent = strings[data.mode]
  $('#hint').textContent = data.mode === 'offline' ? strings.failed : strings.intro
  $('#connect').textContent = data.safe || data.mode === 'offline' ? strings.retry : strings.connect
  $('#language').value = data.preference
  $('#theme').value = data.theme
  statusLine.textContent = ''
  revision++
}
api.onLocaleChanged(() => api.settings().then(render))
api.settings().then(data => {
  render(data)
  $('#url').value = data.workspaceUrl
  for (const url of data.recentWorkspaces) $('#recent').append(new Option(url, url))
  $('main').hidden = false
})
$('.row').onchange = async () => {
  render(await api.preferences({ language: $('#language').value, theme: $('#theme').value }))
}
$('#url').oninput = () => {
  revision++
  statusLine.textContent = ''
}
$('#reset').onclick = () => api.reset()
$('#check').onclick = async () => {
  const current = ++revision
  statusLine.textContent = strings.checking
  const result = await api.check($('#url').value.trim())
  if (revision === current) statusLine.textContent = result.message
}
$('form').onsubmit = async event => {
  event.preventDefault()
  revision++
  if (!await api.connect($('#url').value.trim())) statusLine.textContent = strings.invalid
}
