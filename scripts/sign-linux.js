const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const PUBLIC_KEY = 'blasto-linux-signing-key.asc'

function signPackages(dir, key, passphrase) {
  const packages = ['.AppImage', '.deb'].flatMap(ext => {
    const found = fs.readdirSync(dir).filter(name => name.endsWith(ext))
    if (!found.length) throw new Error(`No ${ext} package to sign in ${dir}`)
    return found.map(name => path.join(dir, name))
  })
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'blasto-gpg-'))
  const gpg = (args, input) => execFileSync('gpg', ['--homedir', home, '--batch', '--no-tty', ...args], {
    input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']
  })
  try {
    gpg(['--import'], key)
    const records = gpg(['--with-colons', '--list-secret-keys']).split('\n').map(line => line.split(':'))
    if (records.filter(([type]) => type === 'sec').length !== 1) throw new Error('LINUX_GPG_KEY must hold exactly one secret key')
    const fingerprint = records.find(([type]) => type === 'fpr')[9]
    for (const file of packages) {
      gpg(['--yes', '--pinentry-mode', 'loopback', '--passphrase-fd', '0', '--local-user', fingerprint,
        '--armor', '--output', `${file}.asc`, '--detach-sign', file], passphrase)
      gpg(['--verify', `${file}.asc`, file])
    }
    fs.writeFileSync(path.join(dir, PUBLIC_KEY), gpg(['--armor', '--export', fingerprint]))
    return { fingerprint, packages }
  } finally {
    try {
      execFileSync('gpgconf', ['--homedir', home, '--kill', 'all'], { stdio: 'ignore' })
    } finally {
      fs.rmSync(home, { recursive: true, force: true })
    }
  }
}

if (require.main === module) {
  const { LINUX_GPG_KEY, LINUX_GPG_PASSPHRASE } = process.env
  const { fingerprint, packages } = signPackages('dist', LINUX_GPG_KEY, LINUX_GPG_PASSPHRASE)
  console.log(`Signed ${packages.map(file => path.basename(file)).join(', ')} with ${fingerprint}`)
}
module.exports = { signPackages, PUBLIC_KEY }
