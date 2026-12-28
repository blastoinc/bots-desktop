const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { dictionaries } = require('../src/shared/i18n')

const html = fs.readFileSync('src/renderer/shell.html', 'utf8')
const script = fs.readFileSync('src/renderer/shell.js', 'utf8')
const strings = dictionaries.en
const settle = () => new Promise(resolve => setImmediate(resolve))

/** Runs shell.js against stub nodes for the selectors it uses. */
async function open(state = {}, api = {}) {
  const nodes = {}
  const node = selector => nodes[selector] ??= { dataset: {}, textContent: '', hidden: false, append() {}, setAttribute() {} }
  const document = { documentElement: { setAttribute() {} }, querySelector: node, querySelectorAll: () => [] }
  const data = {
    preference: 'auto', theme_preference: 'system', workspaceUrl: null, lastBlastoUrl: 'https://bots.tenant.test', recentWorkspaces: [],
    safe: false, mode: 'welcome', language: 'en', strings, ...state
  }
  const calls = []
  vm.runInNewContext(script, { document, Option: class {}, window: { blastoDesktop: {
    onLocaleChanged() {}, onThemeChanged() {}, settings: async () => data, reset: () => calls.push('reset'), ...api
  } } })
  await settle()
  return { $: node, calls, data }
}

test('the shell keeps every control labeled and its strict policy', () => {
  assert.ok(html.includes("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'"))
  assert.match(html, /<label for="url" data-text="blastoUrl">/)
  assert.match(html, /<label for="language" data-text="language">/)
  for (const id of ['connect', 'check', 'reset', 'retry', 'recent', 'more', 'advanced', 'workspace', 'qr', 'qr-panel', 'username', 'password', 'password-form', 'core-form']) {
    assert.ok(html.includes(`id="${id}"`), id)
  }
  assert.match(html, /<form id="core-form" method="post">/)
  assert.match(html, /<form id="password-form" method="post">/)
  assert.match(html, /id="username"[^>]*name="username"[^>]*autocomplete="username"/)
  assert.match(html, /id="password"[^>]*name="password"[^>]*type="password"[^>]*autocomplete="current-password"/)
  assert.match(html, /id="password-submit"[^>]*type="submit"/)
  assert.doesNotMatch(html, /autocomplete="off"/)
  assert.match(html, /id="advanced" hidden/)
  assert.match(html, /id="more"[^>]*aria-expanded="false"/)
  for (const theme of ['system', 'light', 'dark']) assert.ok(html.includes(`data-theme-choice="${theme}"`), theme)
  assert.match(html, /role="group" aria-labelledby="theme-label"/)
  assert.doesNotMatch(html, /style=|<script>/)
  for (const [, id] of script.matchAll(/\$\('#([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id)
})

test('welcome and preferences show only a title, offline and recovery add one line', async () => {
  for (const [state, title, hint, connect] of [
    [{}, strings.welcome, '', strings.connect],
    [{ mode: 'settings' }, strings.settings, '', strings.connect],
    [{ mode: 'offline' }, strings.offline, strings.failed, strings.retry],
    [{ safe: true }, strings.safe, strings.warning, strings.retry]
  ]) {
    const { $, calls } = await open(state)
    assert.equal($('h1').textContent, title)
    assert.equal($('#hint').textContent, hint)
    assert.equal($('#hint').hidden, !hint)
    assert.equal($('#connect').textContent, strings.ssoSignIn)
    assert.equal($('#reset').hidden, !state.safe)
    assert.equal($('#advanced').hidden, true)
    assert.equal($('#preferences').hidden, state.mode !== 'settings')
    assert.equal($('#core-form').hidden, state.mode === 'settings')
    $('#more').onclick()
    assert.equal($('#advanced').hidden, false)
    assert.equal($('#preferences').hidden, false)
    assert.equal($('#core-form').hidden, false)
    assert.equal($('main').hidden, false)
    $('#reset').onclick()
    assert.deepEqual(calls, ['reset'])
  }
})

test('the outline shows only while the app opens, in both languages', async () => {
  let changed
  for (const [language, strings] of Object.entries(dictionaries)) {
    const { $, data } = await open({ mode: 'opening', language, strings }, { onLocaleChanged(callback) { changed = callback } })
    assert.deepEqual([$('#outline').hidden, $('main').hidden], [false, true])
    data.mode = 'welcome'
    changed()
    await settle()
    assert.deepEqual([$('#outline').hidden, $('main').hidden], [true, false])
    assert.equal($('h1').textContent, strings.welcome)
  }
  assert.match(html, /<main hidden>/)
  assert.match(html, /<div id="outline" hidden>\s*<span data-text="opening"><\/span>/)
  assert.equal(html.match(/aria-hidden="true"/g).length, 2)
})

test('a check reports one short result and an edit discards a stale one', async () => {
  let finish
  const { $ } = await open({}, { check: () => new Promise(resolve => { finish = resolve }) })
  const status = $('[role=status]')
  const error = $('.action-error')
  for (const [ok, message] of [[true, strings.checked], [false, strings.invalid], [false, strings.failed]]) {
    const done = $('#check').onclick()
    assert.equal(status.textContent, strings.checking)
    assert.equal(status.dataset.state, 'busy')
    assert.equal($('#check').disabled, true)
    finish({ ok, message })
    await done
    assert.equal(error.hidden, ok)
    assert.equal(ok ? status.textContent : $('.action-error-message').textContent, message)
    if (!ok) assert.equal(status.textContent, '')
    assert.equal($('#check').disabled, false)
  }
  const done = $('#check').onclick()
  $('#url').oninput()
  finish({ ok: true, message: strings.checked })
  await done
  assert.equal(status.textContent, '')
  assert.equal($('#check').disabled, false)
})

test('connect explains a bad address and failed preferences can be retried', async () => {
  let fail = true
  const { $, data } = await open({}, {
    signIn: async () => ({ ok: false, message: strings.invalid }),
    connect: async () => false,
    preferences: async () => {
      if (fail) throw Error()
      return { ...data, synced: false }
    }
  })
  await $('#core-form').onsubmit({ preventDefault() {} })
  assert.equal($('.action-error-message').textContent, strings.invalid)
  assert.equal($('#retry').hidden, false)
  await $('#language').onchange()
  assert.equal($('.action-error-message').textContent, strings.themeFailed)
  assert.equal($('#retry').hidden, false)
  fail = false
  await $('#retry').onclick()
  await settle()
  assert.equal($('.action-error').hidden, true)
  assert.equal($('[role=status]').textContent, strings.themeLocal)
})
