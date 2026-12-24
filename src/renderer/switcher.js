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
    panel.append(element('h2', label), list, footer)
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
  header.replaceChildren(trigger)
})
