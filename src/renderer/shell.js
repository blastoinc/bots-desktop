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

function setBusy(button, busy) {
  if (!button) return
  if (busy) button.setAttribute('data-state', 'busy')
  else button.removeAttribute('data-state')
  button.disabled = !!busy
}

function showError(message, retry) {
  errorBox.hidden = !message
  errorBox.querySelector('.action-error-message').textContent = message || ''
  lastAction = retry || null
  statusLine.dataset.state = message ? 'error' : ''
}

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
  paintTheme(data.theme_preference || data.theme || 'system')
  statusLine.textContent = ''
  statusLine.dataset.state = ''
  showError('')
  revision++
}

async function savePreferences() {
  const current = ++revision
  statusLine.dataset.state = ''
  statusLine.textContent = strings.saving
  showError('')
  try {
    const data = await api.preferences({ language: $('#language').value, theme_preference: themePreference })
    if (revision !== current) return
    render(data)
    statusLine.dataset.state = data.synced === false ? '' : 'saved'
    statusLine.textContent = data.synced === false ? strings.themeLocal : strings.themeSaved
  } catch {
    if (revision !== current) return
    statusLine.textContent = ''
    showError(strings.themeFailed, savePreferences)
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
document.querySelector('.theme-segmented').onclick = event => {
  const choice = event.target.closest('[data-theme-choice]')
  if (!choice || choice.dataset.themeChoice === themePreference) return
  paintTheme(choice.dataset.themeChoice)
  savePreferences()
}
$('#url').oninput = () => {
  revision++
  statusLine.textContent = ''
  showError('')
}
$('#reset').onclick = () => api.reset()
$('#retry').onclick = () => lastAction?.()
$('#check').onclick = async () => {
  const current = ++revision
  const button = $('#check')
  setBusy(button, true)
  statusLine.dataset.state = ''
  statusLine.textContent = strings.checking
  showError('')
  try {
    const result = await api.check($('#url').value.trim())
    if (revision !== current) return
    const failed = result.message === strings.failed
    button.dataset.state = failed ? 'error' : 'success'
    statusLine.dataset.state = failed ? 'error' : 'saved'
    statusLine.textContent = result.message
    if (failed) showError(result.message, () => $('#check').click())
  } catch {
    if (revision !== current) return
    button.dataset.state = 'error'
    statusLine.textContent = ''
    showError(strings.failed, () => $('#check').click())
  } finally {
    if (revision === current) button.disabled = false
  }
}
$('form').onsubmit = async event => {
  event.preventDefault()
  const current = ++revision
  const button = $('#connect')
  setBusy(button, true)
  statusLine.dataset.state = ''
  statusLine.textContent = strings.connecting
  showError('')
  try {
    if (!await api.connect($('#url').value.trim())) {
      if (revision !== current) return
      button.dataset.state = 'error'
      statusLine.textContent = ''
      showError(strings.invalid, () => $('form').requestSubmit())
    }
  } catch {
    if (revision !== current) return
    button.dataset.state = 'error'
    statusLine.textContent = ''
    showError(strings.failed, () => $('form').requestSubmit())
  } finally {
    if (revision === current) setBusy(button, false)
  }
}
