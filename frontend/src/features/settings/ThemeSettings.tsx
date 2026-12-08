import React, {useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import {emptyTheme, readTheme, saveTheme, validTheme, type Theme} from './theme';

export function ThemeSettings() {
  const {t} = useTranslation(undefined, {i18n});
  const [draft, setDraft] = useState<Theme>(readTheme);
  const [message, setMessage] = useState<'invalid' | 'failed' | 'saved' | 'resetDone' | null>(null);
  function update(key: keyof Theme, value: string) {
    setDraft((current) => ({...current, [key]: value}));
    setMessage(null);
  }
  function save(theme: Theme, reset = false) {
    if (!validTheme(theme)) {
      setMessage('invalid');
      return;
    }
    try {
      saveTheme(theme);
      setDraft(theme);
      setMessage(reset ? 'resetDone' : 'saved');
    } catch {
      setMessage('failed');
    }
  }
  return (
    <section
      className="settings-info theme-settings"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement)
          event.preventDefault();
      }}
    >
      <h3>{t('themeSettings.heading')}</h3>
      <p>{t('themeSettings.help')}</p>
      <label>
        {t('themeSettings.mode')}
        <select value={draft.mode} onChange={(event) => update('mode', event.target.value)}>
          <option value="system">{t('themeSettings.system')}</option>
          <option value="dark">{t('themeSettings.dark')}</option>
          <option value="light">{t('themeSettings.light')}</option>
        </select>
      </label>
      <label>
        {t('themeSettings.bodyFont')}
        <input
          value={draft.bodyFont}
          placeholder={"'DM Sans', sans-serif"}
          onChange={(event) => update('bodyFont', event.target.value)}
        />
      </label>
      <label>
        {t('themeSettings.headingFont')}
        <input
          value={draft.headingFont}
          placeholder={'Manrope, sans-serif'}
          onChange={(event) => update('headingFont', event.target.value)}
        />
      </label>
      <label>
        {t('themeSettings.accent')}
        <input
          value={draft.accent}
          placeholder={'#dca957'}
          onChange={(event) => update('accent', event.target.value)}
        />
      </label>
      <label>
        {t('themeSettings.buttonRadius')}
        <input
          value={draft.buttonRadius}
          placeholder={'7px'}
          onChange={(event) => update('buttonRadius', event.target.value)}
        />
      </label>
      <details>
        <summary>{t('themeSettings.advanced')}</summary>
        <p>{t('themeSettings.cssHelp')}</p>
        <label>
          {t('themeSettings.css')}
          <textarea
            className="code"
            rows={8}
            spellCheck={false}
            value={draft.css}
            placeholder={':root {\n  --color-canvas: #101419;\n  --radius-card: 11px;\n}'}
            onChange={(event) => update('css', event.target.value)}
          />
        </label>
      </details>
      {message && (
        <p role={message === 'invalid' || message === 'failed' ? 'alert' : 'status'}>
          {t(`themeSettings.${message}`)}
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={() => save(draft)}>
          {t('themeSettings.apply')}
        </button>
        <button type="button" onClick={() => save({...emptyTheme}, true)}>
          {t('themeSettings.reset')}
        </button>
      </div>
    </section>
  );
}
