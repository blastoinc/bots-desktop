const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// electron-builder notarizes with notarytool when APPLE_API_KEY points at the .p8 file.
function prepare(env = process.env, dir = env.RUNNER_TEMP || os.tmpdir()) {
  const key = path.join(dir, 'apple-api-key.p8')
  fs.writeFileSync(key, env.APPLE_API_KEY_P8, { mode: 0o600 })
  return key
}

if (require.main === module) prepare()
module.exports = { prepare }
