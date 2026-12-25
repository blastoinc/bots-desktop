const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const PUBLIC_KEY = 'blasto-release-key.asc'
const SUMS = 'SHA256SUMS'

function normalizeFingerprint(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase()
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function primaryFingerprint(records) {
  const secret = records.findIndex(([type]) => type === 'sec')
  const fingerprint = records.slice(secret + 1).find(([type]) => type === 'fpr')
  if (secret < 0 || !fingerprint) throw new Error('LINUX_GPG_PRIVATE_KEY must hold exactly one secret key')
  return fingerprint[9]
}

function signPackages(dir, key, passphrase, expectedFingerprint) {
  const pinned = normalizeFingerprint(expectedFingerprint)
  if (!/^[0-9A-F]{40}$/.test(pinned)) throw new Error('LINUX_GPG_FINGERPRINT must be the full 40-character fingerprint')
  const packages = ['.AppImage', '.deb'].flatMap(ext => {
    const found = fs.readdirSync(dir).filter(name => name.endsWith(ext)).sort()
    if (!found.length) throw new Error(`No ${ext} package to sign in ${dir}`)
    return found.map(name => path.join(dir, name))
  })
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-gpg-'))
  const publicHome = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-gpg-pub-'))
  const gpg = (args, input, homedir = home) => execFileSync('gpg', ['--homedir', homedir, '--batch', '--no-tty', ...args], {
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']
  })
  try {
    gpg(['--import'], key)
    const records = gpg(['--with-colons', '--list-secret-keys']).split('\n').map(line => line.split(':'))
    if (records.filter(([type]) => type === 'sec').length !== 1) throw new Error('LINUX_GPG_PRIVATE_KEY must hold exactly one secret key')
    const fingerprint = primaryFingerprint(records)
    if (fingerprint !== pinned) throw new Error('The private key does not match LINUX_GPG_FINGERPRINT')
    const sign = file => {
      gpg(['--yes', '--pinentry-mode', 'loopback', '--passphrase-fd', '0', '--local-user', fingerprint,
        '--digest-algo', 'SHA512', '--armor', '--output', `${file}.asc`, '--detach-sign', file], passphrase)
    }
    for (const file of packages) sign(file)
    const sums = packages.map(file => `${sha256File(file)}  ${path.basename(file)}`).join('\n') + '\n'
    fs.writeFileSync(path.join(dir, SUMS), sums)
    sign(path.join(dir, SUMS))
    fs.writeFileSync(path.join(dir, PUBLIC_KEY), gpg(['--armor', '--export', fingerprint]))
    gpg(['--import', path.join(dir, PUBLIC_KEY)], undefined, publicHome)
    for (const file of [...packages, path.join(dir, SUMS)]) {
      const status = gpg(['--status-fd', '1', '--verify', `${file}.asc`, file], undefined, publicHome)
      const signer = status.split('\n').find(line => line.includes('VALIDSIG'))?.trim().split(/\s+/).pop()
      if (signer !== fingerprint) throw new Error(`Unexpected signer for ${path.basename(file)}`)
    }
    return { fingerprint, packages }
  } finally {
    for (const dir of [home, publicHome]) {
      try {
        execFileSync('gpgconf', ['--homedir', dir, '--kill', 'all'], { stdio: 'ignore' })
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  }
}

if (require.main === module) {
  const { LINUX_GPG_PRIVATE_KEY, LINUX_GPG_PASSPHRASE, LINUX_GPG_FINGERPRINT } = process.env
  const { fingerprint, packages } = signPackages('dist', LINUX_GPG_PRIVATE_KEY, LINUX_GPG_PASSPHRASE, LINUX_GPG_FINGERPRINT)
  console.log(`Signed ${packages.map(file => path.basename(file)).join(', ')} and ${SUMS} with ${fingerprint}`)
}
module.exports = { signPackages, PUBLIC_KEY, SUMS, normalizeFingerprint }
