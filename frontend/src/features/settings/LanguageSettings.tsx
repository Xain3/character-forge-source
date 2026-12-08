import React from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {
  frontendLanguageKey,
  frontendLanguages,
  InterfaceError,
  isFrontendLanguage,
} from '../../i18n/i18n';
import diagnosticsI18n, {
  diagnosticLanguageKey,
  diagnosticLanguages,
  isDiagnosticLanguage,
} from '../../i18n/diagnosticsI18n';

type Props = {
  debugMode?: boolean;
  onError: (message: InterfaceError) => void;
};

export function LanguageSettings({debugMode = false, onError}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const {i18n: diagnostics} = useTranslation(undefined, {i18n: diagnosticsI18n});
  async function changeFrontend(value: string) {
    if (!isFrontendLanguage(value)) {
      onError(new InterfaceError('languageSettings.unsupportedInterface', {language: value}));
      return;
    }
    try {
      window.localStorage.setItem(frontendLanguageKey, value);
      await i18n.changeLanguage(value);
    } catch (error) {
      onError(new InterfaceError('languageSettings.changeFailed'));
    }
  }
  async function changeDiagnostics(value: string) {
    if (!isDiagnosticLanguage(value)) {
      onError(new InterfaceError('languageSettings.unsupportedDiagnostics', {language: value}));
      return;
    }
    try {
      window.localStorage.setItem(diagnosticLanguageKey, value);
      await diagnostics.changeLanguage(value);
    } catch (error) {
      onError(new InterfaceError('languageSettings.changeFailed'));
    }
  }
  return (
    <section className="settings-info">
      <h3>{t('languageSettings.heading')}</h3>
      <label>
        {t('languageSettings.frontend')}
        <select
          value={i18n.resolvedLanguage || 'en'}
          onChange={(event) => void changeFrontend(event.target.value)}
        >
          {frontendLanguages.map((language) => (
            <option key={language} value={language}>
              {t('languageSettings.english')}
            </option>
          ))}
        </select>
      </label>
      <p>{t('languageSettings.frontendHelp')}</p>
      {debugMode && (
        <>
          <label>
            {t('languageSettings.diagnostics')}
            <select
              value={diagnostics.resolvedLanguage || 'en'}
              onChange={(event) => void changeDiagnostics(event.target.value)}
            >
              {diagnosticLanguages.map((language) => (
                <option key={language} value={language}>
                  {t('languageSettings.english')}
                </option>
              ))}
            </select>
          </label>
          <p>{t('languageSettings.diagnosticsHelp')}</p>
        </>
      )}
    </section>
  );
}
