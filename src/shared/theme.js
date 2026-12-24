const values = ['system', 'light', 'dark']
const canvas = { light: '#F8F7FC', dark: '#141318' }

function preference(value) {
  return values.includes(value) ? value : null
}

function choose(value) {
  return preference(value) || 'system'
}

function resolved(themePreference, dark) {
  const source = choose(themePreference)
  if (source === 'light' || source === 'dark') return source
  return dark ? 'dark' : 'light'
}

function canvasColor(themePreference, dark) {
  return canvas[resolved(themePreference, dark)]
}

function argument(themePreference) {
  return '--blasto-theme=' + choose(themePreference)
}

function fromArgv(argv = []) {
  const flag = [...argv].reverse().find(value => typeof value === 'string' && value.startsWith('--blasto-theme='))
  return choose(flag && flag.slice('--blasto-theme='.length))
}

function payload(theme, themePreference) {
  const source = choose(themePreference ?? theme?.themeSource)
  return {
    source,
    dark: !!theme?.shouldUseDarkColors,
    theme_preference: source,
    resolved: resolved(source, theme?.shouldUseDarkColors)
  }
}

module.exports = { values, canvas, preference, choose, resolved, canvasColor, argument, fromArgv, payload }
