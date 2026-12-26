const bridge = window.appSwitcher
const header = document.querySelector('header')
const statusLine = document.querySelector('[role=status]')
let apps, strings, mac, trigger, panel, search, list, index

function element(tag, text, attrs = {}) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  return node
}

function mark(node, id, name) {
  node.append(element('img', '', { src: '../../assets/' + id + '.svg', alt: '' }), element('span', name))
}

function closePanel() {
  if (!panel) return
  panel.remove()
  panel = search = list = null
  trigger.setAttribute('aria-expanded', 'false')
  trigger.focus()
  bridge.expand(false)
}

async function activate(id, event) {
  closePanel()
  if (id === 'bots') return
  const opened = await bridge.launch(id, event.ctrlKey || event.metaKey || event.button === 1)
  if (!opened) statusLine.textContent = strings.switcher_error
}

function select(next) {
  const rows = [...list.children]
  if (!rows.length) return
  index = (next + rows.length) % rows.length
  if (search) {
    rows.forEach((row, i) => row.setAttribute('aria-selected', i === index))
    search.setAttribute('aria-activedescendant', rows[index].id)
    rows[index].scrollIntoView({ block: 'nearest' })
  } else rows[index].focus()
}

function results() {
  list.replaceChildren()
  const query = search?.value.trim().toLowerCase() || ''
  for (const { id, name } of apps) {
    if (!name.toLowerCase().includes(query)) continue
    const row = element('button', '', {
      role: search ? 'option' : 'menuitemradio', id, tabindex: -1
    })
    mark(row, id, name)
    if (!search) row.setAttribute('aria-checked', id === 'bots')
    if (id === 'bots') {
      row.setAttribute('aria-current', 'page')
      row.setAttribute('aria-label', name + ', ' + strings.switcher_current_badge)
      row.append(element('b', '✓', { 'aria-hidden': true }))
    }
    row.onclick = event => activate(id, event)
    row.onauxclick = event => { if (event.button === 1) activate(id, event) }
    if (search) row.onmousedown = event => event.preventDefault()
    else row.onfocus = () => { index = [...list.children].indexOf(row) }
    list.append(row)
  }
  if (search) {
    search.removeAttribute('aria-activedescendant')
    panel.querySelector('p').hidden = !!list.children.length
  }
  select(0)
}

function show(quick) {
  if (apps.length <= 1) return
  closePanel()
  statusLine.textContent = ''
  trigger.setAttribute('aria-expanded', 'true')
  bridge.expand(true)
  const label = strings.switcher_menu_label
  panel = element(quick ? 'dialog' : 'section', '', { 'aria-label': label })
  list = element('div', '', { id: 'apps', role: quick ? 'listbox' : 'menu', 'aria-label': label })
  document.body.append(panel)
  if (quick) {
    const field = element('div', '', { class: 'field' })
    search = element('input', '', {
      role: 'combobox', placeholder: strings.switcher_search_placeholder, 'aria-label': strings.switcher_aria_label,
      'aria-controls': 'apps', 'aria-autocomplete': 'list', 'aria-expanded': true, spellcheck: false
    })
    search.oninput = results
    const esc = element('button', 'Esc', { 'aria-label': strings.switcher_close })
    esc.onclick = closePanel
    field.append(element('i', '', { 'aria-hidden': true }), search, esc)
    panel.append(field, list, element('p', strings.switcher_no_results, { role: 'status' }))
    panel.setAttribute('aria-modal', 'true')
    panel.oncancel = event => {
      event.preventDefault()
      closePanel()
    }
    panel.showModal()
    search.focus()
  } else {
    const footer = element('footer', strings.switcher_shortcut_hint)
    footer.append(element('kbd', mac ? '⌘K' : 'Ctrl+K'))
    panel.append(list, footer)
  }
  results()
}

document.addEventListener('pointerdown', event => {
  if (!panel || trigger.contains(event.target)) return
  const { left, right, top, bottom } = panel.getBoundingClientRect()
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
    event.preventDefault()
    closePanel()
  }
})
document.addEventListener('keydown', event => {
  if (!panel) return
  const count = list.children.length
  const { key } = event
  if (key === 'Escape' || (key === 'Tab' && !search)) closePanel()
  else if (key === 'Tab') (document.activeElement === search ? panel.querySelector('button') : search).focus()
  else if (key === 'ArrowDown') select(index + 1)
  else if (key === 'ArrowUp') select(index - 1)
  else if (key === 'Home') select(0)
  else if (key === 'End') select(count - 1)
  else if (key === 'Enter' && search && document.activeElement === search) {
    if (count) activate(list.children[index].id, event)
  } else return
  event.preventDefault()
})
bridge.jump(() => show(true))
bridge.subscribe(data => {
  if (document.documentElement.lang === data.language && JSON.stringify(apps) === JSON.stringify(data.apps)) return
  closePanel()
  statusLine.textContent = ''
  document.documentElement.lang = data.language
  apps = data.apps
  strings = data.strings
  mac = data.mac
  const multiple = apps.length > 1
  trigger = element(multiple ? 'button' : 'div', '', { class: 'brand' })
  mark(trigger, 'bots', 'Blasto Bots')
  if (multiple) {
    trigger.setAttribute('aria-label', strings.switcher_aria_label + ', Blasto Bots')
    trigger.setAttribute('aria-haspopup', 'menu')
    trigger.setAttribute('aria-expanded', 'false')
    trigger.append(element('i', '', { 'aria-hidden': true }))
    trigger.onclick = () => panel ? closePanel() : show(false)
  }
  const account = document.querySelector('#account')
  header.replaceChildren(trigger, account)
})

const accountsApi = window.accountSwitcher
const accountButton = document.querySelector('#account')
let accountState = { accounts: [], activeAccountId: null, signedIn: false }
let accountPanel

function initials(account) {
  const source = (account?.displayName || account?.email || '?').trim()
  const parts = source.split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase() || '?'
}

function hostOf(url) {
  try { return new URL(url).host } catch { return url || '' }
}

function closeAccounts() {
  if (!accountPanel) return
  accountPanel.remove()
  accountPanel = null
  accountButton.setAttribute('aria-expanded', 'false')
  accountsApi.expand(false)
}

function paintAccountButton() {
  const active = accountState.accounts.find(account => account.id === accountState.activeAccountId) || accountState.accounts[0]
  accountButton.hidden = !accountState.signedIn && !accountState.accounts.length
  if (accountButton.hidden) return closeAccounts()
  accountButton.textContent = initials(active)
  accountButton.setAttribute('aria-label', (accountState.strings?.accounts || 'Account') + (active ? ', ' + (active.displayName || active.email) : ''))
  accountButton.setAttribute('aria-haspopup', 'menu')
  accountButton.setAttribute('aria-expanded', accountPanel ? 'true' : 'false')
}

function showAccounts() {
  closePanel()
  closeAccounts()
  const strings = accountState.strings || {}
  const active = accountState.accounts.find(account => account.id === accountState.activeAccountId) || accountState.accounts[0]
  accountPanel = element('section', '', { class: 'account-panel', role: 'menu', 'aria-label': strings.accounts || 'Account' })
  if (active) {
    const who = element('div', '', { class: 'who' })
    who.append(element('strong', active.displayName || active.email), element('span', active.email), element('span', hostOf(active.baseUrl)))
    accountPanel.append(who)
  }
  for (const account of accountState.accounts) {
    if (account.id === active?.id) continue
    const row = element('button', '', { class: 'row', role: 'menuitem' })
    const meta = element('span', '', { class: 'meta' })
    meta.append(element('span', account.displayName || account.email), element('small', account.email + ' · ' + hostOf(account.baseUrl)))
    row.append(element('b', initials(account), { 'aria-hidden': true }), meta)
    row.onclick = async () => {
      closeAccounts()
      await accountsApi.activate(account.id)
    }
    accountPanel.append(row)
  }
  const add = element('button', strings.addAccount || 'Add another account', { class: 'row', role: 'menuitem' })
  add.onclick = async () => { closeAccounts(); await accountsApi.add() }
  const out = element('button', strings.signOut || 'Sign out', { class: 'row', role: 'menuitem' })
  out.onclick = async () => { closeAccounts(); await accountsApi.signOut() }
  accountPanel.append(add, out)
  if (accountState.accounts.length > 1) {
    const all = element('button', strings.signOutAll || 'Sign out of all accounts', { class: 'row', role: 'menuitem' })
    all.onclick = async () => { closeAccounts(); await accountsApi.signOutAll() }
    accountPanel.append(all)
  }
  document.body.append(accountPanel)
  accountButton.setAttribute('aria-expanded', 'true')
  accountsApi.expand(true)
}

accountButton.onclick = () => accountPanel ? closeAccounts() : showAccounts()
document.addEventListener('pointerdown', event => {
  if (!accountPanel || accountButton.contains(event.target) || accountPanel.contains(event.target)) return
  closeAccounts()
})
accountsApi.subscribe(data => {
  accountState = data
  if (data.language) document.documentElement.lang = data.language
  paintAccountButton()
})
