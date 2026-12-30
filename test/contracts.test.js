const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { dictionaries, translate, negotiate, formatDateTime } = require('../src/shared/i18n')
const service = require('../spec/service.json')
const i18n = require('../spec/i18n.json')
const { supported } = require('../src/main/api')

test('locale negotiation and dates follow contract', () => {
  assert.equal(negotiate('es', ['en']), 'es')
  assert.equal(negotiate('auto', ['bad_locale', 'fr', 'ES-mx', 'en-US']), 'es')
  assert.equal(negotiate('auto', ['ja-JP']), 'en')
  const date = new Date(2026, 0, 20, 17, 15)
  for (const lang of ['en', 'es']) {
    assert.equal(formatDateTime(lang, date), new Intl.DateTimeFormat(i18n.locales[lang], {
      dateStyle: 'medium', timeStyle: 'short'
    }).format(date))
  }
})
test('nonempty translation and placeholder parity', () => {
  const { en, es } = dictionaries
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort())
  const tokens = text => (text.match(/{{\w+}}/g) || []).sort()
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim() && es[key].trim(), key)
    assert.deepEqual(tokens(en[key]), tokens(es[key]), key)
  }
  assert.equal(translate('es', 'active', { count: 2 }), 'Bots activos · 2')
})
test('Spanish copy uses formal usted', () => {
  const informal = [
    'tú|tu|tus|ti|te|contigo|tuy[oa]s?',
    'puedes|quieres|tienes|decides|necesitas|debes|sabes|haces|eliges|cambias|cambiáis|suscribes',
    'digas|puedas|quieras|tengas|hagas|necesites|conéctate|inténtalo|pruébalo'
  ].join('|')
  const informalWord = new RegExp('(?<![\\p{L}\\p{N}_])(?:' + informal + ')(?![\\p{L}\\p{N}_])', 'iu')
  const commands = [
    'introduce|restablece|comprueba|revisa|vuelve|empieza|crea|elige|configura|contacta|instala',
    'abre|selecciona|escribe|haz|pon|guarda|pulsa|usa|lee|descubre|conoce|conecta|activa|cambia',
    'añade|agrega|envía|ejecuta|conserva|toma|observa|espera|termina|ahorra|inicia'
  ].join('|')
  const command = new RegExp('^(?:' + commands + ')(?![\\p{L}\\p{N}_])', 'iu')
  // Require command context for nouns such as "Descarga completada" and "Prueba gratuita".
  const ambiguousCommand = /^(?:prueba|descarga|consulta)\s+(?:el|la|los|las|un|una|su|sus|este|esta|ahora|aquí|Blasto)(?![\p{L}\p{N}_])/iu

  // All bundled Spanish UI, including the help menu and OAuth responses, uses this catalog.
  for (const [key, value] of Object.entries(dictionaries.es)) {
    const text = value.replace(/{{\w+}}/g, ' ')
    assert.doesNotMatch(text, informalWord, key)
    for (const clause of text.split(/[.,!?¡¿:·…]|\s+[yo]\s+/iu)) {
      assert.doesNotMatch(clause.trim(), command, key)
      assert.doesNotMatch(clause.trim(), ambiguousCommand, key)
    }
  }
})
test('user-facing copy, specs, docs and source have no em dashes', () => {
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name)
      if (item.isDirectory()) visit(file)
      else assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\u2014|\\u2014|&mdash;|&#8212;/, file)
    }
  }
  for (const dir of ['src', 'spec', 'docs']) visit(dir)
  assert.doesNotMatch(fs.readFileSync('README.md', 'utf8'), /\u2014/)
})
test('service and packaging identity', () => {
  assert.equal(service.version, 5)
  assert.equal(i18n.version, 5)
  assert.equal(service.id, 'bots-desktop')
  assert.equal(service.pairsWith, 'blastoinc/bots')
  assert.deepEqual(service.compatibility.capabilities, supported)
  const config = fs.readFileSync('electron-builder.yml', 'utf8')
  for (const field of [service.appId, service.name, 'blasto-bots', `provider: ${service.updates.provider}`, `owner: ${service.updates.owner}`, `repo: ${service.updates.repo}`,
    'hardenedRuntime: true', 'arm64', 'dmg', 'zip', 'nsis', 'AppImage', 'deb',
    `main: ${service.distribution.main}`, '"!src/**/*"', '"!node_modules/**/*"']) assert.ok(config.includes(field), field)
  assert.doesNotMatch(config, /^ +- src\//m)
  assert.equal(require('../package.json').productName, service.name)
})
test('packaged icons stay specific to Blasto Bots', () => {
  const builder = fs.readFileSync('electron-builder.yml', 'utf8')
  assert.match(builder, /icon: build\/icon\.png/)
  assert.match(fs.readFileSync('src/main/index.js', 'utf8'), /asset\('icon-256\.png'\)/)
  assert.match(fs.readFileSync('src/main/index.js', 'utf8'), /asset\('tray-icon\.png'\)/)
  const svg = fs.readFileSync('assets/icon.svg', 'utf8')
  assert.match(svg, /#ad4828/)
  assert.match(svg, /#f29a75/)
  assert.doesNotMatch(svg, /vibe|pulse|forge|command-center/i)
  const icon = fs.readFileSync('build/icon.png')
  const tray = fs.readFileSync('assets/tray-icon.png')
  assert.notEqual(icon.equals(tray), true)
})
test('PNG headers and dimensions', () => {
  for (const [file, size] of [['build/icon.png', 512], ['assets/icon-256.png', 256], ['assets/tray-icon.png', 32]]) {
    const png = fs.readFileSync(file)
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(png.toString('ascii', 12, 16), 'IHDR')
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
    assert.equal(png.toString('ascii', -8 + png.length, png.length - 4), 'IEND')
  }
})
test('repository branding', () => {
  const forbidden = new RegExp([['blasto', '333'].join(''), ['fore', 'man'].join('')].join('|'), 'i')
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist', 'dist-app', 'package-lock.json'].includes(item.name)) continue
      const file = path.join(dir, item.name)
      assert.doesNotMatch(file, forbidden)
      if (item.isDirectory()) visit(file)
      else if (item.isFile() && !file.endsWith('.png')) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), forbidden)
    }
  }
  visit('.')
})

test('all JavaScript parses with Node', () => {
  require('../scripts/syntax')
})
