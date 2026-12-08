import i18next from 'i18next';
import {initReactI18next} from 'react-i18next';
import en from '../locales/en/interface.json';
import workspace from '../locales/en/workspace.json';
import components from '../locales/en/components.json';

const i18n = i18next.createInstance();
export const frontendLanguageKey = 'character-forge:frontend-language';
export const frontendLanguages = ['en'] as const;
export type FrontendLanguage = (typeof frontendLanguages)[number];

export function isFrontendLanguage(value: string | null): value is FrontendLanguage {
  return frontendLanguages.some((language) => language === value);
}

export async function applyFrontendDefault(value: unknown) {
  if (typeof value !== 'string' || !isFrontendLanguage(value))
    throw new InterfaceError('languageSettings.unsupportedConfiguredInterface', {
      language: String(value),
    });
  if (!isFrontendLanguage(window.localStorage.getItem(frontendLanguageKey)))
    await i18n.changeLanguage(value);
}

const storedLanguage =
  typeof window === 'undefined' ? null : window.localStorage.getItem(frontendLanguageKey);

void i18n.use(initReactI18next).init({
  resources: {en: {translation: {...en, ...workspace, ...components}}},
  lng: isFrontendLanguage(storedLanguage) ? storedLanguage : 'en',
  fallbackLng: 'en',
  initAsync: false,
  interpolation: {escapeValue: false},
});

export class InterfaceError extends Error {
  constructor(
    public key: string,
    public values: Record<string, unknown> = {},
  ) {
    super(String(i18n.t(key, values)));
  }
}

export function interfaceError(error: unknown, fallbackKey = 'errors.requestFailed'): string {
  if (error instanceof InterfaceError) return String(i18n.t(error.key, error.values));
  if (
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    (typeof DOMException !== 'undefined' && error instanceof DOMException)
  )
    return String(i18n.t(fallbackKey));
  if (typeof error === 'string' && error) return error;
  return error instanceof Error && error.message ? error.message : String(i18n.t(fallbackKey));
}

const interfaceLocale = () => i18n.language || 'en';
export function formatNumber(value: number, options?: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat(interfaceLocale(), options).format(value);
}
export function formatDate(value: string | number | Date, options?: Intl.DateTimeFormatOptions) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? String(i18n.t('common.unknownDate'))
    : new Intl.DateTimeFormat(interfaceLocale(), options).format(date);
}
export function formatList(
  items: string[],
  options: Intl.ListFormatOptions = {style: 'long', type: 'conjunction'},
) {
  return new Intl.ListFormat(interfaceLocale(), options).format(items);
}

if (typeof document !== 'undefined') {
  const updateDocument = () => {
    document.documentElement.lang = i18n.resolvedLanguage || 'en';
    document.title = String(i18n.t('common.pageTitle'));
  };
  updateDocument();
  i18n.on('languageChanged', updateDocument);
}

export default i18n;
