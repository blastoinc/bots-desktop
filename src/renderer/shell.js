const api = window.blastoDesktop
const $ = selector => document.querySelector(selector)
const statusLine = $('[role=status]')
const errorBox = $('.action-error')
let strings
let revision = 0
let themePreference = 'system'
let lastAction = null
let moreOpen = false

function paintTheme(value) {
  themePreference = value
  document.documentElement.setAttribute('data-theme', value)
  document.querySelectorAll('[data-theme-choice]').forEach(button => {
    button.setAttribute('aria-pressed', button.dataset.themeChoice === value)
  })
}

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

function paintMore() {
  $('#advanced').hidden = !moreOpen
  $('#more').setAttribute('aria-expanded', moreOpen)
}

function render(data) {
  strings = data.strings
  document.documentElement.lang = data.language
  document.querySelectorAll('[data-text]').forEach(node => {
    node.textContent = strings[node.dataset.text]
  })
  const hint = data.safe ? strings.warning : data.mode === 'offline' ? strings.failed : ''
  $('h1').textContent = data.safe ? strings.safe : data.mode === 'settings' ? strings.settings : strings.welcome
  $('#hint').textContent = hint
  $('#hint').hidden = !hint
  $('#reset').hidden = !data.safe
  $('#connect').textContent = strings.ssoSignIn
  $('#language').value = data.preference
  paintTheme(data.theme_preference || data.theme || 'system')
  paintMore()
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

async function run(button, message, action) {
  const current = ++revision
  button.disabled = true
  setStatus(message, 'busy')
  try {
    const finish = await action($('#url').value.trim())
    if (revision === current) finish()
  } catch {
    if (revision === current) showError(strings.failed, () => run(button, message, action))
  } finally {
    button.disabled = false
  }
}

api.onLocaleChanged(() => api.settings().then(render))
api.onThemeChanged(detail => paintTheme(detail.theme_preference || detail.source || 'system'))
api.settings().then(data => {
  render(data)
  $('#url').value = data.lastBlastoUrl || data.workspaceUrl || ''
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
$('#more').onclick = () => {
  moreOpen = !moreOpen
  paintMore()
}
$('#check').onclick = () => run($('#check'), strings.checking, async url => {
  const { ok, message } = await api.check(url)
  return () => ok ? setStatus(message, 'done') : showError(message, () => $('#check').onclick())
})
$('#workspace').onclick = () => run($('#workspace'), strings.connecting, async url => {
  const connected = await api.connect(url)
  return () => connected ? setStatus(strings.connecting, 'busy') : showError(strings.invalid, () => $('#workspace').onclick())
})
$('form').onsubmit = event => {
  event.preventDefault()
  return run($('#connect'), strings.connecting, async url => {
    const result = await api.signIn(url)
    return () => {
      if (result?.ok) return setStatus(strings.connecting, 'busy')
      showError(result?.message || strings.ssoFailed, () => $('form').onsubmit({ preventDefault() {} }))
    }
  })
}
