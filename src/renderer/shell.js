const api = window.blastoDesktop
const $ = selector => document.querySelector(selector)
const statusLine = $('[role=status]')
const errorBox = $('.action-error')
let strings
let revision = 0
let themePreference = 'system'
let lastAction = null

function paintTheme(value) {
  themePreference = value
  document.documentElement.setAttribute('data-theme', value)
  document.querySelectorAll('[data-theme-choice]').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.themeChoice === value)
  })
}

// Only one of the status line and the error is shown at a time.
function setStatus(text = '', state = '') {
  statusLine.textContent = text
  statusLine.dataset.state = state
  errorBox.hidden = true
}

function showError(message, retry = null) {
  setStatus()
  $('.action-error-message').textContent = message
  $('#retry').hidden = !retry
  lastAction = retry
  errorBox.hidden = false
}

function render(data) {
  strings = data.strings
  document.documentElement.lang = data.language
  document.querySelectorAll('[data-text]').forEach(node => {
    node.textContent = strings[node.dataset.text]
  })
  const hint = data.safe ? strings.warning : data.mode === 'offline' ? strings.failed : ''
  $('h1').textContent = data.safe ? strings.safe : strings[data.mode]
  $('#hint').textContent = hint
  $('#hint').hidden = !hint
  $('#reset').hidden = !data.safe
  $('#connect').textContent = hint ? strings.retry : strings.connect
  $('#language').value = data.preference
  paintTheme(data.theme_preference || data.theme || 'system')
  setStatus()
  revision++
}

async function savePreferences() {
  const current = ++revision
  setStatus(strings.saving, 'busy')
  try {
    const data = await api.preferences({ language: $('#language').value, theme_preference: themePreference })
    if (revision !== current) return
    render(data)
    if (data.synced === false) setStatus(strings.themeLocal)
    else setStatus(strings.themeSaved, 'done')
  } catch {
    if (revision === current) showError(strings.themeFailed, savePreferences)
  }
}

/** Runs one workspace action. Editing the address meanwhile discards its result. */
async function run(button, message, action) {
  const current = ++revision
  button.disabled = true
  setStatus(message, 'busy')
  try {
    const finish = await action($('#url').value.trim())
    if (revision === current) finish()
  } catch {
    if (revision === current) showError(strings.failed)
  } finally {
    button.disabled = false
  }
}

api.onLocaleChanged(() => api.settings().then(render))
api.onThemeChanged(detail => paintTheme(detail.theme_preference || detail.source || 'system'))
api.settings().then(data => {
  render(data)
  $('#url').value = data.workspaceUrl
  for (const url of data.recentWorkspaces) $('#recent').append(new Option(url, url))
  $('main').hidden = false
})
$('#language').onchange = savePreferences
$('.theme-segmented').onclick = event => {
  const choice = event.target.closest('[data-theme-choice]')
  if (!choice || choice.dataset.themeChoice === themePreference) return
  paintTheme(choice.dataset.themeChoice)
  savePreferences()
}
$('#url').oninput = () => {
  revision++
  setStatus()
}
$('#reset').onclick = () => api.reset()
$('#retry').onclick = () => lastAction?.()
$('#check').onclick = () => run($('#check'), strings.checking, async url => {
  const { ok, message } = await api.check(url)
  return () => ok ? setStatus(message, 'done') : showError(message)
})
$('form').onsubmit = event => {
  event.preventDefault()
  return run($('#connect'), strings.connecting, async url => {
    const connected = await api.connect(url)
    return () => connected ? setStatus(strings.connecting, 'busy') : showError(strings.invalid)
  })
}
