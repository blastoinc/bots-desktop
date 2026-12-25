const { spawnSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function capture(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  const output = `${result.stdout || ''}${result.stderr || ''}`
  if (result.status !== 0) {
    throw new Error(output.trim() || `${command} ${args.join(' ')} failed`)
  }
  return output
}

function list(dir, match) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    if (entry.name.endsWith('.app')) return match(entry.name, file) ? [file] : []
    if (entry.isDirectory()) return list(file, match)
    return match(entry.name, file) ? [file] : []
  })
}

function identityFrom(app) {
  const details = capture('codesign', ['--display', '--verbose=2', app])
  const authority = details.split('\n').find(line => line.startsWith('Authority=Developer ID Application: '))
  if (!authority) throw new Error(`No Developer ID Application identity on ${app}`)
  return authority.slice('Authority='.length)
}

function decodeCertificate(value) {
  const text = String(value || '').trim()
  if (!text) throw new Error('MACOS_CERTIFICATE_P12 is missing')
  if (fs.existsSync(text)) return fs.readFileSync(text)
  return Buffer.from(text.replace(/\s+/g, ''), 'base64')
}

function withSigningKeychain(env, run) {
  const password = env.MACOS_CERTIFICATE_PASSWORD
  if (!password) throw new Error('MACOS_CERTIFICATE_PASSWORD is missing')
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-mac-sign-'))
  const keychain = path.join(work, 'signing.keychain-db')
  const keychainPassword = crypto.randomBytes(32).toString('hex')
  const certificate = path.join(work, 'certificate.p12')
  try {
    fs.writeFileSync(certificate, decodeCertificate(env.MACOS_CERTIFICATE_P12), { mode: 0o600 })
    capture('security', ['create-keychain', '-p', keychainPassword, keychain])
    capture('security', ['set-keychain-settings', '-lut', '3600', keychain])
    capture('security', ['unlock-keychain', '-p', keychainPassword, keychain])
    capture('security', ['import', certificate, '-k', keychain, '-P', password, '-T', '/usr/bin/codesign'])
    capture('security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', keychainPassword, keychain])
    capture('security', ['list-keychains', '-d', 'user', '-s', keychain, path.join(os.homedir(), 'Library/Keychains/login.keychain-db')])
    return run(keychain)
  } finally {
    spawnSync('security', ['delete-keychain', keychain], { encoding: 'utf8' })
    fs.rmSync(work, { recursive: true, force: true })
  }
}

function notarize(file, env) {
  const key = env.APPLE_API_KEY
  const keyId = env.APPLE_API_KEY_ID
  const issuer = env.APPLE_API_ISSUER || env.APPLE_API_ISSUER_ID
  if (!key || !keyId || !issuer) throw new Error('APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER_ID are required to notarize')
  capture('xcrun', [
    'notarytool', 'submit', file,
    '--key', key, '--key-id', keyId, '--issuer', issuer,
    '--wait', '--timeout', '30m'
  ])
}

function stapleAndVerifyApp(app, teamId) {
  capture('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])
  const details = capture('codesign', ['--display', '--verbose=2', app])
  if (!/^Authority=Developer ID Application: /m.test(details)) {
    throw new Error(`${app} is not signed with Developer ID Application`)
  }
  if (!/flags=.*runtime/.test(details)) throw new Error(`${app} is missing the hardened runtime`)
  if (!/^Timestamp=/m.test(details)) throw new Error(`${app} has no secure timestamp`)
  const identifier = (details.match(/^TeamIdentifier=(.*)$/m) || [])[1]
  if (identifier !== teamId) throw new Error(`${app} Team ID ${identifier || '(none)'} differs from APPLE_TEAM_ID`)
  capture('xcrun', ['stapler', 'staple', app])
  capture('xcrun', ['stapler', 'validate', app])
  capture('spctl', ['--assess', '--type', 'execute', '--verbose=2', app])
}

function stapleAndVerifyDmg(dmg, identity, keychain, env) {
  capture('codesign', ['--force', '--sign', identity, '--keychain', keychain, '--timestamp', dmg])
  notarize(dmg, env)
  capture('xcrun', ['stapler', 'staple', dmg])
  capture('codesign', ['--verify', '--deep', '--strict', '--verbose=2', dmg])
  capture('xcrun', ['stapler', 'validate', dmg])
  capture('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', dmg])
}

function sha512(file) {
  return crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64')
}

function resolveModule(request) {
  try {
    return require.resolve(request)
  } catch {
    return null
  }
}

function buildBlockMapFn() {
  const candidates = [
    resolveModule('app-builder-lib/out/targets/blockmap/blockmap.js'),
    (() => {
      const pkg = resolveModule('app-builder-lib/package.json')
      return pkg && path.join(path.dirname(pkg), 'out/targets/blockmap/blockmap.js')
    })(),
    (() => {
      const pkg = resolveModule('electron-builder/package.json')
      return pkg && path.join(path.dirname(pkg), 'node_modules/app-builder-lib/out/targets/blockmap/blockmap.js')
    })()
  ]
  for (const file of candidates) {
    if (!file || !fs.existsSync(file)) continue
    const loaded = require(file)
    if (typeof loaded.buildBlockMap === 'function') return loaded.buildBlockMap
  }
  return null
}

function appBuilderPath() {
  try {
    const exported = require('app-builder-bin').appBuilderPath
    if (exported) return exported
  } catch {}
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'ia32' ? 'ia32' : 'x64'
  const candidates = process.platform === 'darwin'
    ? [path.join('node_modules', 'app-builder-bin', 'mac', `app-builder_${process.arch === 'arm64' ? 'arm64' : 'amd64'}`)]
    : process.platform === 'win32'
      ? [path.join('node_modules', 'app-builder-bin', 'win', arch, 'app-builder.exe')]
      : [path.join('node_modules', 'app-builder-bin', 'linux', arch, 'app-builder')]
  return candidates.find(file => fs.existsSync(file)) || null
}

async function writeBlockmap(file, blockmap) {
  const buildBlockMap = buildBlockMapFn()
  if (buildBlockMap) {
    await buildBlockMap(file, 'gzip', blockmap)
    return
  }
  const builder = appBuilderPath()
  if (builder) {
    capture(builder, ['blockmap', '--input', file, '--output', blockmap])
    return
  }
  throw new Error('electron-builder blockmap support is missing, so disk image blockmaps cannot be refreshed')
}

async function refreshDiskImageMetadata(dir, dmgs) {
  const hashes = new Map()
  for (const file of dmgs) {
    const blockmap = `${file}.blockmap`
    await writeBlockmap(file, blockmap)
    hashes.set(path.basename(file), {
      sha512: sha512(file),
      size: fs.statSync(file).size,
      blockMapSize: fs.existsSync(blockmap) ? fs.statSync(blockmap).size : undefined
    })
  }
  for (const name of fs.readdirSync(dir).filter(entry => /^latest.*\.yml$/.test(entry))) {
    const file = path.join(dir, name)
    const lines = fs.readFileSync(file, 'utf8').split('\n')
    let current = null
    let topLevel = null
    const next = lines.map(line => {
      const url = line.match(/^\s+- url:\s+(\S+)\s*$/)
      if (url) {
        current = hashes.get(path.basename(url[1])) || null
        return line
      }
      const top = line.match(/^path:\s+(\S+)\s*$/)
      if (top) {
        current = null
        topLevel = hashes.get(path.basename(top[1])) || null
        return line
      }
      if (current) {
        if (/^\s+sha512:\s+/.test(line)) return line.replace(/sha512:\s+\S+/, `sha512: ${current.sha512}`)
        if (/^\s+size:\s+/.test(line)) return line.replace(/size:\s+\S+/, `size: ${current.size}`)
        if (current.blockMapSize && /^\s+blockMapSize:\s+/.test(line)) {
          return line.replace(/blockMapSize:\s+\S+/, `blockMapSize: ${current.blockMapSize}`)
        }
      }
      if (topLevel && /^sha512:\s+/.test(line)) return `sha512: ${topLevel.sha512}`
      return line
    })
    fs.writeFileSync(file, next.join('\n'))
  }
}

async function staplePackages(dir = 'dist', env = process.env) {
  const teamId = env.APPLE_TEAM_ID || ''
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('APPLE_TEAM_ID is missing or malformed')
  const apps = list(dir, name => name.endsWith('.app'))
  const dmgs = list(dir, name => name.endsWith('.dmg'))
  if (apps.length !== 2) throw new Error(`Expected arm64 and x64 apps, found ${apps.length}`)
  if (dmgs.length !== 2) throw new Error(`Expected arm64 and x64 disk images, found ${dmgs.length}`)
  const identity = identityFrom(apps[0])
  for (const app of apps) stapleAndVerifyApp(app, teamId)
  withSigningKeychain(env, keychain => {
    for (const dmg of dmgs) stapleAndVerifyDmg(dmg, identity, keychain, env)
  })
  await refreshDiskImageMetadata(dir, dmgs)
  return { apps, dmgs, identity }
}

if (require.main === module) {
  staplePackages().then(({ apps, dmgs }) => {
    console.log(`Stapled and verified ${apps.length} apps and ${dmgs.length} disk images`)
  }).catch(error => {
    console.error(process.env.GITHUB_ACTIONS ? `::error::${error.message}` : error.message)
    process.exitCode = 1
  })
}
module.exports = { staplePackages, refreshDiskImageMetadata, decodeCertificate }
