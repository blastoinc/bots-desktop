const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const out = path.join(root, 'dist-app')

// Paths that src/main resolves from its own folder, relative to dist-app/main.js.
const paths = {
  '../../assets': '../assets',
  '../preload/index.js': 'preload.js',
  '../renderer/shell.html': 'renderer/shell.html'
}

function rewritePaths(code) {
  const missing = new Set(Object.keys(paths))
  const result = code.replace(/\b__dirname\b(?:,(["'`])(.*?)\1)?/g, (match, quote, from) => {
    if (!Object.hasOwn(paths, from)) throw new Error(`Add the packaged location of ${match} to scripts/bundle-app.js`)
    missing.delete(from)
    return `__dirname,"${paths[from]}"`
  })
  if (missing.size) throw new Error(`Paths not found in the main bundle: ${[...missing].join(', ')}`)
  return result
}

// esbuild omits source maps unless asked for them.
function esbuild(...args) {
  execFileSync('npx', ['--yes', 'esbuild@0.25.12', ...args, '--minify', '--legal-comments=none', '--log-level=warning'], {
    cwd: root, stdio: 'inherit', shell: process.platform === 'win32'
  })
}

function bundle() {
  fs.rmSync(out, { recursive: true, force: true })
  const node = ['--bundle', '--platform=node', '--format=cjs', '--external:electron']
  esbuild('src/main/index.js', ...node, '--outfile=dist-app/main.js')
  esbuild('src/preload/index.js', ...node, '--outfile=dist-app/preload.js')

  const renderer = fs.readdirSync(path.join(root, 'src/renderer'))
  const compiled = renderer.filter(name => /\.(js|css)$/.test(name))
  esbuild(...compiled.map(name => `src/renderer/${name}`), '--outdir=dist-app/renderer')
  for (const name of renderer.filter(name => !compiled.includes(name))) {
    fs.cpSync(path.join(root, 'src/renderer', name), path.join(out, 'renderer', name), { recursive: true })
  }

  const main = path.join(out, 'main.js')
  fs.writeFileSync(main, rewritePaths(fs.readFileSync(main, 'utf8')))
  for (const target of Object.values(paths)) {
    if (!fs.existsSync(path.join(out, target))) throw new Error(`The main bundle needs ${target}`)
  }
}

if (require.main === module) bundle()
module.exports = { rewritePaths }
