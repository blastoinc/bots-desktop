const dictionaries = { en: require('./locales/en.json'), es: require('./locales/es.json') }
const locales = { en: 'en-US', es: 'es-ES' }

function negotiate(preference, systems = []) {
  for (const candidate of [preference, ...systems]) {
    if (typeof candidate !== 'string') continue
    try {
      const { language } = new Intl.Locale(candidate)
      if (Object.hasOwn(locales, language)) return language
    } catch {}
  }
  return 'en'
}
function translate(language, key, values = {}) {
  return dictionaries[language][key].replace(/{{(\w+)}}/g, (_, name) => values[name] ?? '')
}
function formatDateTime(language, date) {
  return new Intl.DateTimeFormat(locales[language] || locales.en, {
    dateStyle: 'medium', timeStyle: 'short'
  }).format(date)
}
module.exports = { dictionaries, negotiate, translate, formatDateTime }
