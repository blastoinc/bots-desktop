const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

// electron-builder creates the elevation helper, uninstaller and installer while packaging,
// so a workflow step cannot sign them. This hook reuses the module and Azure login that the
// earlier artifact-signing-action step left on the runner.
function sign({ path }) {
  execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', join(__dirname, 'sign-windows.ps1'), '-Path', path], {
    stdio: 'inherit'
  })
}
module.exports = { sign }
