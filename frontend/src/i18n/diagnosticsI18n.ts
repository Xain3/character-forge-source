import i18next from 'i18next';
import en from '../locales/en/diagnostics.json';

export const diagnosticLanguageKey = 'character-forge:diagnostic-language';
export const diagnosticLanguages = ['en'] as const;
export type DiagnosticLanguage = (typeof diagnosticLanguages)[number];

export function isDiagnosticLanguage(value: string | null): value is DiagnosticLanguage {
  return diagnosticLanguages.some((language) => language === value);
}

const storedLanguage =
  typeof window === 'undefined' ? null : window.localStorage.getItem(diagnosticLanguageKey);
const diagnosticsI18n = i18next.createInstance();

void diagnosticsI18n.init({
  resources: {en: {translation: en}},
  lng: isDiagnosticLanguage(storedLanguage) ? storedLanguage : 'en',
  fallbackLng: 'en',
  initAsync: false,
  interpolation: {escapeValue: false},
});

export default diagnosticsI18n;
