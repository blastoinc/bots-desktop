const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { palettes, choose, resolved, canvasColor, argument, fromArgv, payload } = require('../src/shared/theme')
const { startLoopbackAuth } = require('../src/main/auth')
const { readProfileTheme, writeProfileTheme, themePath, themeCookie, cookieTheme } = require('../src/main/theme')
const { preferences } = require('../src/main/security')
const service = require('../spec/service.json')
const blastospec = JSON.parse(fs.readFileSync('spec/theme.blastospec', 'utf8'))

const origin = 'https://bots.blasto.dev'
const legacy = /#f8f7fc|#161529|#5b587a|#7c3aed|#141318|#1e1d24|#262530|#f6f5fa|#a4a1b5|#ff785a|gradient|Outfit|--blasto-(?!theme=)/i

test('theme_preference resolves system, light and dark without a flash default', () => {
  assert.equal(choose('sepia'), 'system')
  assert.equal(resolved('system', true), 'dark')
  assert.equal(resolved('system', false), 'light')
  assert.equal(resolved('light', true), 'light')
  assert.equal(canvasColor('dark', false), '#1a1a19')
  assert.equal(canvasColor('light', true), '#faf9f5')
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

test('the web client and desktop share the theme cookie', () => {
  const hosted = themeCookie(origin, 'dark')
  assert.ok(hosted.expirationDate > Date.now() / 1000 + 31000000)
  assert.deepEqual({ ...hosted, expirationDate: 0 }, {
    url: origin, name: 'blasto_theme_preference', value: 'dark', path: '/', sameSite: 'lax', secure: true,
    domain: '.blasto.dev', expirationDate: 0
  })
  for (const [own, secure] of [['https://team.example:8443', true], ['http://localhost:8787', false], ['https://notblasto.dev', true]]) {
    const cookie = themeCookie(own, 'light')
    assert.equal(Object.hasOwn(cookie, 'domain'), false, own)
    assert.equal(cookie.secure, secure, own)
  }
  const cookie = { name: 'blasto_theme_preference', value: 'light', domain: '.blasto.dev', hostOnly: false }
  assert.equal(cookieTheme(cookie, origin), 'light')
  assert.equal(cookieTheme({ ...cookie, domain: 'team.example', hostOnly: true }, 'https://team.example:8443'), 'light')
  for (const [changed, target] of [[{ name: 'session' }, origin], [{ value: 'sepia' }, origin], [{}, null],
    [{}, 'https://notblasto.dev'], [{ domain: 'blasto.dev', hostOnly: true }, origin]]) {
    assert.equal(cookieTheme({ ...cookie, ...changed }, target), null)
  }
  const main = fs.readFileSync('src/main/index.js', 'utf8')
  assert.match(main, /client\.cookies\.set\(themeCookie\(/)
  assert.match(main, /client\.cookies\.on\('changed'/)
})

const read = file => fs.readFileSync(file, 'utf8')
const tokens = read('src/renderer/tokens.css')

/** Custom properties in each rule whose selector list ends with the given selector. */
function rule(selector) {
  const start = tokens.indexOf(selector + ' {')
  assert.notEqual(start, -1, selector)
  const body = tokens.slice(start + selector.length + 2, tokens.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/--([\w-]+): (.+);/g)].map(([, name, value]) => [name, value]))
}
const css = {
  light: rule(':root[data-theme="light"]'),
  dark: rule(':root[data-theme="dark"]'),
  system: rule(':root:not([data-theme="light"]):not([data-theme="dark"])')
}

test('Warm Light and Focused Dark match in the spec, main process and renderer', () => {
  assert.deepEqual(palettes, blastospec.tokens)
  for (const mode of ['light', 'dark']) {
    for (const [name, value] of Object.entries(palettes[mode])) assert.equal(css[mode][name], value, mode + ' ' + name)
  }
  assert.deepEqual(css.system, css.dark)
  assert.deepEqual(Object.keys(css.light).sort(), Object.keys(css.dark).sort())
  assert.match(tokens, /--rail: var\(--side\)/)
  assert.match(tokens, /--card: var\(--raise\)/)
  assert.match(tokens, /--display: 'Source Serif 4'/)
  for (const file of ['src/renderer/tokens.css', 'src/renderer/shell.css', 'src/renderer/switcher.css',
    'src/main/auth.js', 'src/preload/index.js', 'src/shared/theme.js']) assert.doesNotMatch(read(file), legacy, file)
  const preload = read('src/preload/index.js')
  for (const { ink, raise, 'line-2': line } of Object.values(palettes)) {
    for (const value of [ink, raise, line]) assert.ok(preload.includes(value), value)
  }
  const themes = service.webParity.themePreference
  assert.deepEqual(blastospec.themes, { light: themes.light, dark: themes.dark })
  const docs = read('docs/WEB_PARITY.md')
  for (const value of ['theme_preference', '/api/profile/theme', 'Warm Light', 'Focused Dark']) {
    assert.ok(docs.includes(value), value)
  }
})

test('Geist ships with the app and never loads from the network', () => {
  const [, font] = /@font-face \{ font-family: 'Geist'; src: url\('([^']+)'\)/.exec(tokens)
  assert.equal(fs.readFileSync('src/renderer/' + font).toString('ascii', 0, 4), 'wOF2')
  assert.match(read('src/renderer/fonts/geist-LICENSE.txt'), /SIL OPEN FONT LICENSE/i)
  assert.doesNotMatch(tokens, /https?:/)
})

test('every custom property used by the renderer is defined', () => {
  for (const file of ['tokens.css', 'shell.css', 'switcher.css']) {
    const text = read('src/renderer/' + file)
    for (const [, name] of text.matchAll(/var\(--([\w-]+)\)/g)) {
      assert.ok(Object.hasOwn(css.light, name) || ['rail', 'card', 'sans', 'display', 'left'].includes(name), file + ' ' + name)
    }
  }
})

test('text colors keep WCAG AA contrast in both themes', () => {
  const luminance = hex => {
    const [r, g, b] = hex.match(/\w\w/g).map(part => parseInt(part, 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a, b) => {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y)
    return (light + 0.05) / (dark + 0.05)
  }
  for (const [mode, values] of Object.entries({ light: css.light, dark: css.dark })) {
    for (const [text, ...surfaces] of [
      ['ink', 'bg', 'side', 'raise', 'bubble'], ['soft', 'bg', 'side', 'raise'], ['mute', 'bg', 'side', 'raise'],
      ['ok', 'bg'], ['danger', 'bg'], ['on-accent', 'accent-fill', 'accent-fill-hover']
    ]) {
      for (const surface of surfaces) {
        const ratio = contrast(values[text], values[surface])
        assert.ok(ratio >= 4.5, `${mode} ${text} on ${surface}: ${ratio.toFixed(2)}`)
      }
    }
    // Focus rings, checkmarks and progress dots need 3:1.
    for (const surface of ['bg', 'side', 'raise']) assert.ok(contrast(values.accent, values[surface]) >= 3, mode + ' ' + surface)
  }
})

test('sign-in completion follows the theme and keeps its strict headers', async t => {
  for (const [theme, mode] of [[{ resolved: 'light', theme_preference: 'light', dark: true }, 'light'],
    [{ resolved: 'dark', theme_preference: 'system', dark: true }, 'dark'], [{}, 'light']]) {
    const server = await startLoopbackAuth({ state: 'abc', language: () => 'en', complete: () => true, theme: () => theme })
    t.after(server.close)
    const response = await fetch(server.redirectUri + '?code=a&state=abc')
    const html = await response.text()
    assert.ok(html.includes(`background:${palettes[mode].bg};color:${palettes[mode].ink}`), mode)
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'")
    assert.doesNotMatch(html, /abc|<script|https?:/)
  }
})
