const values = ['system', 'light', 'dark']

// Warm Light and Focused Dark from src/theme_ui.ts in blastoinc/bots. Keep src/renderer/tokens.css in step.
const palettes = {
  light: {
    bg: '#faf9f5',
    side: '#f5f4ee',
    raise: '#ffffff',
    bubble: '#efece2',
    ink: '#141413',
    mute: '#69665f',
    line: 'rgba(20,20,19,.1)',
    'line-2': 'rgba(20,20,19,.16)',
    hover: 'rgba(20,20,19,.05)',
    on: 'rgba(20,20,19,.075)',
    accent: '#c6613f'
  },
  dark: {
    bg: '#1a1a19',
    side: '#141413',
    raise: '#262624',
    bubble: '#30302d',
    ink: '#efece6',
    soft: '#d2cfc5',
    mute: '#a5a298',
    line: 'rgba(239,236,230,.09)',
    'line-2': 'rgba(239,236,230,.15)',
    hover: 'rgba(239,236,230,.06)',
    on: 'rgba(239,236,230,.09)',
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
