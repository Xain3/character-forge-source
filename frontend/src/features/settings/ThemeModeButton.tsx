import React from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import {type ThemeMode} from './theme';
import {modeIcons, useThemeMode} from './useThemeMode';

const nextModes: Record<ThemeMode, ThemeMode> = {system: 'light', light: 'dark', dark: 'system'};

export function ThemeModeButton({onError}: {onError: () => void}) {
  const {t} = useTranslation(undefined, {i18n});
  const {mode, changeMode} = useThemeMode();
  const nextMode = nextModes[mode];
  const ModeIcon = modeIcons[mode];
  const label = t('themeSettings.cycleMode', {
    current: t(`themeSettings.${mode}`),
    next: t(`themeSettings.${nextMode}`),
  });

  return (
    <button
      type="button"
      className="icon theme-mode-button"
      aria-label={label}
      title={label}
      onClick={() => {
        if (!changeMode(nextMode)) onError();
      }}
    >
      <ModeIcon size={20} aria-hidden="true" />
    </button>
  );
}
