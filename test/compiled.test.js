const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { rewritePaths } = require('../scripts/bundle-app')
const { compiled, packaged, problems, readAsar, readDir } = require('../scripts/verify-compiled')

const contents = name => Buffer.from(name === 'package.json' ? '{"main":"dist-app/main.js"}' : `/* ${name} */`)
const app = extra => new Map([...packaged.map(name => [name, contents(name)]), ...Object.entries(extra || {})
  .map(([name, text]) => [name, Buffer.from(text)])])

function asar(files) {
  const header = { files: {} }
  let offset = 0
  for (const [name, data] of files) {
    const parts = name.split('/')
    const file = parts.pop()
    let dir = header
    for (const part of parts) dir = dir.files[part] ??= { files: {} }
    dir.files[file] = { size: data.length, offset: String(offset) }
    offset += data.length
  }
  const json = Buffer.from(JSON.stringify(header))
  const padded = Math.ceil(json.length / 4) * 4
  const head = Buffer.alloc(16 + padded)
  head.writeUInt32LE(4, 0)
  head.writeUInt32LE(8 + padded, 4)
  head.writeUInt32LE(4 + padded, 8)
  head.writeUInt32LE(json.length, 12)
  json.copy(head, 16)
  return Buffer.concat([head, ...files.values()])
}

test('packaged paths replace source paths in the main bundle', () => {
  const code = 'a.join(__dirname,"../../assets",e);a.join(__dirname,"../preload/index.js");a.join(__dirname,"../renderer/shell.html")'
  assert.equal(rewritePaths(code),
    'a.join(__dirname,"../assets",e);a.join(__dirname,"preload.js");a.join(__dirname,"renderer/shell.html")')
  assert.throws(() => rewritePaths(`${code};a.join(__dirname,"../other")`), /other/)
  assert.throws(() => rewritePaths(`${code};b(__dirname)`), /__dirname/)
  assert.throws(() => rewritePaths('a.join(__dirname,"../../assets")'), /not found/)
})
test('app archives and bundles are read in full', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-compiled-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'app.asar')
  fs.writeFileSync(file, asar(app()))
  const files = readAsar(file)
  assert.deepEqual([...files.keys()].sort(), [...packaged].sort())
  for (const [name, data] of files) assert.equal(data.toString(), contents(name).toString())
  assert.deepEqual(problems(files, packaged), [])

  fs.mkdirSync(path.join(root, 'out/renderer/fonts'), { recursive: true })
  for (const name of compiled) fs.writeFileSync(path.join(root, name.replace('dist-app', 'out')), contents(name))
  assert.deepEqual(problems(readDir(path.join(root, 'out')), compiled), [])
})
test('raw source, source maps and missing entry points are rejected', () => {
  for (const name of ['src/main/index.js', 'test/a.test.js', 'spec/service.json', 'scripts/build.js', 'README.md',
    'node_modules/a/index.js', 'assets/a.js', 'dist-app/main.js.map', 'dist-app/a.ts', 'dist-app/a.tsx', 'dist-app/a.py',
    'dist-app/src/a.js']) assert.deepEqual(problems(app({ [name]: '' }), packaged), [`${name} must not ship`])
  assert.deepEqual(problems(app({ 'dist-app/main.js': '//# sourceMappingURL=main.js.map' }), packaged),
    ['dist-app/main.js references a source map'])
  assert.deepEqual(problems(app({ 'dist-app/main.js': fs.readFileSync('src/main/index.js', 'utf8') }), packaged),
    ['dist-app/main.js is not minified'])
  assert.deepEqual(problems(app({ 'package.json': '{"main":"src/main/index.js"}' }), packaged),
    ['package.json does not start dist-app/main.js'])
  const files = app()
  files.delete('dist-app/main.js')
  assert.deepEqual(problems(files, packaged), ['dist-app/main.js is missing'])
})
