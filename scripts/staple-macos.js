const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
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

function stapleAndVerifyDmg(dmg, identity, env) {
  capture('codesign', ['--force', '--sign', identity, '--timestamp', dmg])
  notarize(dmg, env)
  capture('xcrun', ['stapler', 'staple', dmg])
  capture('codesign', ['--verify', '--deep', '--strict', '--verbose=2', dmg])
  capture('xcrun', ['stapler', 'validate', dmg])
  capture('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', dmg])
}

function staplePackages(dir = 'dist', env = process.env) {
  const teamId = env.APPLE_TEAM_ID || ''
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('APPLE_TEAM_ID is missing or malformed')
  const apps = list(dir, name => name.endsWith('.app'))
  const dmgs = list(dir, name => name.endsWith('.dmg'))
  if (apps.length !== 2) throw new Error(`Expected arm64 and x64 apps, found ${apps.length}`)
  if (dmgs.length !== 2) throw new Error(`Expected arm64 and x64 disk images, found ${dmgs.length}`)
  const identity = identityFrom(apps[0])
  for (const app of apps) stapleAndVerifyApp(app, teamId)
  for (const dmg of dmgs) stapleAndVerifyDmg(dmg, identity, env)
  return { apps, dmgs, identity }
}

if (require.main === module) {
  const { apps, dmgs } = staplePackages()
  console.log(`Stapled and verified ${apps.length} apps and ${dmgs.length} disk images`)
}
module.exports = { staplePackages }
