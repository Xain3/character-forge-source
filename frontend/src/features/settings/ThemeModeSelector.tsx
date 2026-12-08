import React from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import {type ThemeMode} from './theme';
import {modeIcons, useThemeMode} from './useThemeMode';

export function ThemeModeSelector() {
  const {t} = useTranslation(undefined, {i18n});
  const {mode, changeMode} = useThemeMode();
  const ModeIcon = modeIcons[mode];

  return (
    <label className="header-theme-mode">
      <ModeIcon size={16} aria-hidden="true" />
      <select
        aria-label={t('themeSettings.quickMode')}
        value={mode}
        onChange={(event) => changeMode(event.currentTarget.value as ThemeMode)}
      >
        <option value="system">{t('themeSettings.system')}</option>
        <option value="light">{t('themeSettings.light')}</option>
        <option value="dark">{t('themeSettings.dark')}</option>
      </select>
    </label>
  );
}
