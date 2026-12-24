const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { choose, resolved, canvasColor, argument, fromArgv, payload } = require('../src/shared/theme')
const { readProfileTheme, writeProfileTheme, themePath } = require('../src/main/theme')
const { preferences } = require('../src/main/security')
const service = require('../spec/service.json')
const blastospec = JSON.parse(fs.readFileSync('spec/theme.blastospec', 'utf8'))

const origin = 'https://bots.blasto.dev'
const legacy = /#f7f6f2|#fffefa|#ad4828|#1f1e1d|#f29a75|#282725/i

test('theme_preference resolves system, light and dark without a flash default', () => {
  assert.equal(choose('sepia'), 'system')
  assert.equal(resolved('system', true), 'dark')
  assert.equal(resolved('system', false), 'light')
  assert.equal(resolved('light', true), 'light')
  assert.equal(canvasColor('dark', false), '#141318')
  assert.equal(canvasColor('light', true), '#F8F7FC')
  assert.equal(argument('dark'), '--blasto-theme=dark')
  assert.equal(fromArgv(['--blasto-theme=light']), 'light')
  assert.deepEqual(payload({ themeSource: 'system', shouldUseDarkColors: false }, 'dark'), {
    source: 'dark', dark: false, theme_preference: 'dark', resolved: 'dark'
  })
  assert.deepEqual(preferences('persist:blasto-bots', 'light').additionalArguments, ['--blasto-theme=light'])
})

test('workspace profile theme stays additive and ignores unknown payloads', async () => {
  const calls = []
  const request = async (url, options) => {
    calls.push([url, options.method, options.body])
    if (options.method === 'PUT') return { ok: true, json: async () => ({ theme_preference: 'light', synced: true }) }
    return { ok: true, json: async () => ({ data: { theme_preference: 'dark' }, synced: true }) }
  }
  assert.deepEqual(await readProfileTheme(origin, request), { theme_preference: 'dark', synced: true })
  assert.deepEqual(await writeProfileTheme(origin, request, 'light'), { theme_preference: 'light', synced: true })
  assert.equal(await writeProfileTheme(origin, request, 'sepia'), null)
  assert.equal(await readProfileTheme(origin, async () => ({ ok: false })), null)
  assert.deepEqual(calls.map(call => call[0]), [origin + themePath, origin + themePath])
  assert.equal(service.webParity.themePreference.setting, 'theme_preference')
  assert.equal(blastospec.profile.endpoint, themePath)
  assert.ok(service.webParity.webEndpoints.includes(themePath))
})

test('desktop chrome uses the locked 06 and 03 tokens', () => {
  const tokens = fs.readFileSync('src/renderer/tokens.css', 'utf8')
  const shell = fs.readFileSync('src/renderer/shell.css', 'utf8')
  const switcher = fs.readFileSync('src/renderer/switcher.css', 'utf8')
  const html = fs.readFileSync('src/renderer/shell.html', 'utf8')
  for (const value of ['#F8F7FC', '#F0EEF9', '#FFFFFF', '#161529', '#5B587A', '#E3E0F2', '#7C3AED',
    '#141318', '#1B1A22', '#1E1D24', '#262530', '#F6F5FA', '#A4A1B5', '#2E2C3A', '#FF785A',
    '#0D9488', '#EA580C', '#E11D48', '#38BDF8', '#8B5CF6', '#34D399', '#FBBF24', '#FB7185', '#60A5FA', '#C084FC']) {
    assert.ok(tokens.includes(value), value)
  }
  assert.match(tokens, /Outfit/)
  assert.match(tokens, /Geist Mono/)
  assert.match(tokens, /--blasto-radius-md: 11px/)
  assert.match(tokens, /--blasto-radius-lg: 20px/)
  assert.match(html, /data-theme-choice="system"/)
  assert.match(html, /tokens.css/)
  for (const css of [tokens, shell, switcher]) assert.doesNotMatch(css, legacy)
  const docs = fs.readFileSync('docs/WEB_PARITY.md', 'utf8')
  assert.ok(docs.includes('theme_preference'))
  assert.ok(docs.includes('/api/profile/theme'))
  assert.ok(docs.includes('06'))
  assert.ok(docs.includes('03'))
})
