const api = window.blastoDesktop
const $ = selector => document.querySelector(selector)
const statusLine = $('[role=status]')
const errorBox = $('.action-error')
let strings
let revision = 0
let themePreference = 'system'
let lastAction = null
let moreOpen = false
let settingsMode = false
let qrTimer
let qrPoll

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
  $('#core-form').hidden = settingsMode && !moreOpen
  $('#preferences').hidden = !settingsMode && !moreOpen
  $('#more').setAttribute('aria-expanded', moreOpen)
}

function stopQr() {
  clearInterval(qrTimer)
  clearTimeout(qrPoll)
  qrTimer = qrPoll = null
}

function paintQr(svg) {
  const image = $('#qr-image')
  image.replaceChildren()
  if (!svg) return
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
  image.append(parsed.documentElement)
}

function countdown(expiresAt) {
  const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
  const minutes = Math.floor(left / 60)
  const seconds = String(left % 60).padStart(2, '0')
  $('#qr-wait').textContent = left ? strings.qrExpires.replace('{{time}}', minutes + ':' + seconds) : strings.qrExpired
  return left
}

async function pollQr(expiresAt) {
  if (!countdown(expiresAt)) return
  try {
    const result = await api.qrStatus()
    if (result?.ok && result.signedIn) return setStatus(strings.connecting, 'busy')
    if (result?.status === 'expired' || result?.status === 'denied') {
      $('#qr-wait').textContent = strings.qrExpired
      return
    }
  } catch {}
  qrPoll = setTimeout(() => pollQr(expiresAt), 1500)
}

async function startQr() {
  stopQr()
  const current = ++revision
  setStatus(strings.connecting, 'busy')
  try {
    const result = await api.qrStart($('#url').value.trim())
    if (revision !== current) return
    if (!result?.ok) return showError(result?.message || strings.qrFailed, startQr)
    $('#login').hidden = true
    $('#qr-panel').hidden = false
    paintQr(result.svg)
    setStatus()
    countdown(result.expiresAt)
    qrTimer = setInterval(() => countdown(result.expiresAt), 1000)
    pollQr(result.expiresAt)
  } catch {
    if (revision === current) showError(strings.qrFailed, startQr)
  }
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
  $('#connect').textContent = strings.ssoSignIn
  $('#language').value = data.preference
  paintTheme(data.theme_preference || data.theme || 'system')
  $('#outline').hidden = data.mode !== 'opening'
  $('main').hidden = data.mode === 'opening'
  settingsMode = data.mode === 'settings' && !data.safe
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

// The app answers false once it has moved on to the workspace.
api.onLocaleChanged(() => api.settings().then(data => data && render(data)))
api.onThemeChanged(detail => paintTheme(detail.theme_preference || detail.source || 'system'))
api.settings().then(data => {
  render(data)
  $('#url').value = data.lastBlastoUrl || data.workspaceUrl || ''
  for (const url of data.recentWorkspaces) $('#recent').append(new Option(url, url))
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
$('#qr').onclick = startQr
$('#qr-refresh').onclick = startQr
$('#qr-cancel').onclick = () => {
  stopQr()
  api.qrCancel()
  $('#qr-panel').hidden = true
  $('#login').hidden = false
  paintQr()
}
$('#core-form').onsubmit = event => {
  event.preventDefault()
  return run($('#connect'), strings.connecting, async url => {
    const result = await api.signIn(url)
    return () => {
      if (result?.ok) return setStatus(strings.connecting, 'busy')
      showError(result?.message || strings.ssoFailed, () => $('#core-form').onsubmit({ preventDefault() {} }))
    }
  })
}
$('#password-form').onsubmit = event => {
  event.preventDefault()
  return run($('#password-submit'), strings.connecting, async url => {
    const result = await api.passwordSignIn({
      url, username: $('#username').value.trim(), password: $('#password').value
    })
    $('#password').value = ''
    return () => {
      if (result?.ok) return setStatus(strings.connecting, 'busy')
      showError(result?.message || strings.passwordFailed, () => $('#password-form').onsubmit({ preventDefault() {} }))
    }
  })
}
