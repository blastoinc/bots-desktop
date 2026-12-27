const fs = require('node:fs')
const path = require('node:path')

const compiled = ['main.js', 'preload.js', 'renderer/shell.html', 'renderer/shell.js', 'renderer/shell.css',
  'renderer/tokens.css', 'renderer/switcher.html', 'renderer/switcher.js', 'renderer/switcher.css',
  'renderer/fonts/geist.woff2', 'renderer/fonts/geist-LICENSE.txt']
  .map(name => `dist-app/${name}`)
const packaged = [...compiled, 'package.json', 'assets/icon-256.png', 'assets/tray-icon.png',
  ...['command-center', 'core', 'vibe', 'pulse', 'bots', 'admin'].map(id => 'assets/' + id + '.svg')]
const allowed = /^(dist-app\/.+|assets\/[^/]+\.(png|svg|ico|icns)|LICENSE|package\.json)$/
const source = /(^|\/)(src|tests?|spec|scripts|node_modules)\/|\.([cm]?ts|tsx|jsx|py|map)$/i

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(file) : [file]
  })
}

function readDir(dir) {
  return new Map(walk(dir).map(file =>
    [`dist-app/${path.relative(dir, file).replaceAll('\\', '/')}`, fs.readFileSync(file)]))
}

// An ASAR starts with two pickles: the header size at byte 4, then the JSON length at byte 12
// and the JSON itself at byte 16. File offsets count from the end of the header.
function readAsar(file) {
  const archive = fs.readFileSync(file)
  const base = 8 + archive.readUInt32LE(4)
  const header = JSON.parse(archive.toString('utf8', 16, 16 + archive.readUInt32LE(12)))
  const files = new Map()
  function visit(entries, prefix) {
    for (const [key, entry] of Object.entries(entries)) {
      const name = prefix + key
      if (entry.files) visit(entry.files, `${name}/`)
      else if (entry.unpacked) files.set(name, fs.readFileSync(path.join(`${file}.unpacked`, name)))
      else if (entry.link) files.set(name, Buffer.from(entry.link))
      else files.set(name, archive.subarray(base + Number(entry.offset), base + Number(entry.offset) + entry.size))
    }
  }
  visit(header.files, '')
  return files
}

function minified(data) {
  const lines = data.toString('utf8').trim().split('\n').length
  return lines <= 5 || data.length / lines >= 120
}

function problems(files, required) {
  const found = required.filter(name => !files.has(name)).map(name => `${name} is missing`)
  for (const [name, data] of files) {
    if (source.test(name) || !allowed.test(name)) found.push(`${name} must not ship`)
    if (data.includes('sourceMappingURL')) found.push(`${name} references a source map`)
    if (/\.(js|css)$/.test(name) && !minified(data)) found.push(`${name} is not minified`)
  }
  if (required.includes('package.json') && files.has('package.json') &&
    JSON.parse(files.get('package.json')).main !== 'dist-app/main.js') found.push('package.json does not start dist-app/main.js')
  return found
}

function targets(option, target) {
  if (option === '--dir' && target) return [[target, readDir(target), compiled]]
  if (option !== '--asar' || !target) throw new Error('Use --dir <dist-app> or --asar <app.asar or build folder>')
  const archives = fs.statSync(target).isDirectory()
    ? walk(target).filter(file => path.basename(file) === 'app.asar') : [target]
  if (!archives.length) throw new Error(`No app.asar in ${target}`)
  return archives.map(file => [file, readAsar(file), packaged])
}

if (require.main === module) {
  for (const [name, files, required] of targets(...process.argv.slice(2))) {
    const found = problems(files, required)
    for (const problem of found) console.error(`::error::${name}: ${problem}`)
    if (found.length) process.exitCode = 1
    else console.log(`${name} contains only compiled output (${files.size} files)`)
  }
}
module.exports = { compiled, packaged, problems, readAsar, readDir }
