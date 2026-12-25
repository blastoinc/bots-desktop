const values = ['system', 'light', 'dark']

// Warm Light and Focused Dark. Keep these in step with src/renderer/tokens.css.
const palettes = {
  light: {
    bg: '#faf9f5',
    side: '#f4f2ea',
    raise: '#ffffff',
    bubble: '#efece2',
    ink: '#1f1e1d',
    mute: '#69665f',
    line: 'rgba(31,30,29,.1)',
    'line-2': 'rgba(31,30,29,.16)',
    hover: 'rgba(31,30,29,.05)',
    on: 'rgba(31,30,29,.075)',
    accent: '#c6613f'
  },
  dark: {
    bg: '#262624',
    side: '#1f1e1d',
    raise: '#30302d',
    bubble: '#363532',
    ink: '#eeece4',
    soft: '#d2cfc5',
    mute: '#a5a298',
    line: 'rgba(238,236,228,.09)',
    'line-2': 'rgba(238,236,228,.15)',
    hover: 'rgba(238,236,228,.06)',
    on: 'rgba(238,236,228,.09)',
    accent: '#d97757'
  }
}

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
  return palettes[resolved(themePreference, dark)].bg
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

module.exports = { values, palettes, preference, choose, resolved, canvasColor, argument, fromArgv, payload }
